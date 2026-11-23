import { parseBestmoveLine, parseInfoLine } from './uci.js'

const HANDSHAKE_TIMEOUT_MS = 20000
// How long a search may overrun its own time limit, or keep going after `stop`,
// before the engine is considered hung.
const OVERRUN_GRACE_MS = 15000
const STOP_GRACE_MS = 5000

const NO_MOVE = Object.freeze({ bestmove: null, ponder: null })
const CANCELLED = Object.freeze({ bestmove: null, ponder: null, cancelled: true })

/**
 * A small promise-based wrapper around the Stockfish Web Worker.
 *
 * This talks to the engine purely over the UCI text protocol — every command sent
 * with postMessage() is a line of UCI, every message received is a line (or
 * several newline-joined lines) of UCI output. Nothing here is chess-aware; move
 * legality and game state live in chess.js instead (see hooks/useChessGame.js).
 *
 * The single-threaded WebAssembly build is strict about timing: while a search is
 * running — including the moment between `stop` and its final `bestmove` — any
 * command other than `stop` (`setoption`, `isready`, `ucinewgame`, a new
 * `position`/`go`) can crash it with "RuntimeError: unreachable", after which it
 * never answers again. So this client keeps at most one search running, and while
 * one is, a newer request just waits in a single "pending" slot (replacing any
 * older request still waiting there) until that search's `bestmove` has arrived.
 * Every request settles exactly once: with the engine's answer, or with
 * `{ bestmove: null, cancelled: true }` if it was stopped or superseded.
 */
export class StockfishClient {
  constructor(scriptUrl) {
    this.scriptUrl = scriptUrl
    this.worker = null
    this.current = null // the search the engine is running: { onInfo, resolve, discarded }
    this.pending = null // the next search, started once the engine is idle: { fen, limits, onInfo, options, resolve }
    this.stopSent = false
    this.newGamePending = false
    this.watchdog = null
    this.handshake = null // single-slot resolver used only during setup
    this.onError = null // (message: string) => void, set by the caller
    this.dead = false
  }

  /**
   * Start the worker and wait for it to complete the `uci` / `isready` handshake.
   *
   * Each step below arms the line-listener with _awaitLine() *before* sending the
   * command that triggers the reply. That ordering matters: it guarantees the
   * listener exists before the (possibly very fast) response can arrive, instead
   * of racing a postMessage against a .then() callback.
   */
  init() {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve()
      }

      try {
        this.worker = new Worker(this.scriptUrl)
      } catch (err) {
        reject(err)
        return
      }

      const timer = setTimeout(
        () => finish(new Error('Timed out waiting for the chess engine to start.')),
        HANDSHAKE_TIMEOUT_MS,
      )

      this.worker.onerror = (event) => {
        event?.preventDefault?.()
        if (!settled) finish(new Error('The chess engine failed to load in this browser.'))
        else this._fail('The chess engine stopped unexpectedly.')
      }

      this.worker.onmessage = (event) => this._onMessage(event.data)

      const uciAcked = this._awaitLine((line) => line === 'uciok')
      this.worker.postMessage('uci')

      uciAcked
        .then(() => {
          const isReady = this._awaitLine((line) => line === 'readyok')
          this.worker.postMessage('isready')
          return isReady
        })
        .then(() => finish())
        .catch((err) => finish(err))
    })
  }

  /**
   * Tell the engine a new game is starting (clears its hash and history). Cancels
   * any search in progress; if one is still winding down, the reset is sent as
   * soon as the engine is idle, ahead of the next search.
   */
  newGame() {
    if (!this._usable()) return
    this.stop()
    if (this.current) this.newGamePending = true
    else this.worker.postMessage('ucinewgame')
  }

  /**
   * Search a position and resolve with { bestmove, ponder } once the engine
   * replies. `onInfo(info)` is called for each parsed `info` line of this search
   * while it's the current one. `limits` is `{ movetime?, depth? }`; at least one
   * should be set. `options` are UCI options (e.g. { UCI_Elo: 1500 }) applied
   * just before this search starts.
   */
  search(fen, limits, onInfo, options = {}) {
    if (!this._usable()) return Promise.resolve(NO_MOVE)
    return new Promise((resolve) => {
      // An older request that never got to start is superseded outright.
      if (this.pending) this.pending.resolve(CANCELLED)
      this.pending = { fen, limits, onInfo, options, resolve }
      if (this.current) this._stopCurrent()
      else this._startPending()
    })
  }

  /** Cancel whatever search is queued/running. Safe to call when nothing is running. */
  stop() {
    if (this.pending) {
      this.pending.resolve(CANCELLED)
      this.pending = null
    }
    if (this.current) this._stopCurrent()
  }

  terminate() {
    this._settleAll()
    this.worker?.terminate()
    this.worker = null
    this.dead = true
  }

  // --- internals -----------------------------------------------------------

  _usable() {
    return !!this.worker && !this.dead
  }

  _stopCurrent() {
    this.current.discarded = true
    if (this.stopSent) return
    this.stopSent = true
    this.worker.postMessage('stop')
    this._armWatchdog(STOP_GRACE_MS)
  }

  _startPending() {
    const job = this.pending
    this.pending = null
    if (!job || !this._usable()) return

    if (this.newGamePending) {
      this.newGamePending = false
      this.worker.postMessage('ucinewgame')
    }
    for (const [name, value] of Object.entries(job.options)) {
      if (value === undefined || value === null) continue
      this.worker.postMessage(`setoption name ${name} value ${value}`)
    }
    this.worker.postMessage(`position fen ${job.fen}`)
    const parts = ['go']
    if (typeof job.limits.depth === 'number') parts.push('depth', String(job.limits.depth))
    if (typeof job.limits.movetime === 'number') parts.push('movetime', String(Math.round(job.limits.movetime)))
    this.worker.postMessage(parts.join(' '))

    this.current = { onInfo: job.onInfo, resolve: job.resolve, discarded: false }
    this.stopSent = false
    // A time-limited search that runs far past its limit means the engine hung.
    if (typeof job.limits.movetime === 'number') this._armWatchdog(job.limits.movetime + OVERRUN_GRACE_MS)
    else this._clearWatchdog()
  }

  _armWatchdog(ms) {
    this._clearWatchdog()
    this.watchdog = setTimeout(() => this._fail('The chess engine stopped responding.'), ms)
  }

  _clearWatchdog() {
    clearTimeout(this.watchdog)
    this.watchdog = null
  }

  /** The worker crashed or hung: settle everything still waiting on it and report it once. */
  _fail(message) {
    if (this.dead) return
    this.dead = true
    this._settleAll()
    this.onError?.(message)
  }

  _settleAll() {
    this._clearWatchdog()
    const { current, pending } = this
    this.current = null
    this.pending = null
    current?.resolve(CANCELLED)
    pending?.resolve(CANCELLED)
  }

  _onMessage(raw) {
    String(raw)
      .split('\n')
      .forEach((line) => this._dispatch(line))
  }

  _dispatch(line) {
    if (!line) return

    if (this.handshake && this.handshake.test(line)) {
      const { resolve } = this.handshake
      this.handshake = null
      resolve()
      return
    }

    if (line.startsWith('info')) {
      const top = this.current
      if (top && !top.discarded && top.onInfo) {
        const info = parseInfoLine(line)
        if (info) top.onInfo(info)
      }
      return
    }

    if (line.startsWith('bestmove')) {
      this._clearWatchdog()
      const entry = this.current
      this.current = null
      this.stopSent = false
      entry?.resolve(entry.discarded ? CANCELLED : parseBestmoveLine(line))
      // The engine is idle now — the only safe moment to send it anything else.
      if (this.pending) this._startPending()
      else if (this.newGamePending && this._usable()) {
        this.newGamePending = false
        this.worker.postMessage('ucinewgame')
      }
    }
  }

  _awaitLine(test) {
    return new Promise((resolve) => {
      this.handshake = { test, resolve }
    })
  }
}
