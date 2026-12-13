import { useCallback, useEffect, useMemo, useState } from 'react'
import CrazyBoard from './CrazyBoard.jsx'
import { squareAtPoint } from '../lib/squareAtPoint.js'
import PiecePalette from './PiecePalette.jsx'
import PlayerPanel from './PlayerPanel.jsx'
import TimerPanel from './TimerPanel.jsx'
import DifficultyPanel from './DifficultyPanel.jsx'
import AppearancePanel from './AppearancePanel.jsx'
import GameControls from './GameControls.jsx'
import GameStatusBanner from './GameStatusBanner.jsx'
import GameOverModal from './GameOverModal.jsx'
import MoveHistory from './MoveHistory.jsx'
import EvalBar from './EvalBar.jsx'
import ClockDisplay from './ClockDisplay.jsx'
import CapturedPiecesBar from './CapturedPiecesBar.jsx'
import PromotionPicker from './PromotionPicker.jsx'
import { useLocalStorage } from '../hooks/useLocalStorage.js'
import { useClock } from '../hooks/useClock.js'
import { resolveTimeControl } from '../lib/timeControl.js'
import { getTier } from '../lib/difficulty.js'
import { describeResult } from '../lib/result.js'
import { getPieceIconUrl } from '../lib/pieceIcons.js'
import {
  MAX_SIZE,
  MIN_SIZE,
  PIECE_VALUE,
  ROLE_LETTER,
  applyMove,
  countPieces,
  emptyBoard,
  findKing,
  gameStatus,
  inCheck,
  makePiece,
  moveText,
  newGame,
  opponent,
  resizeBoard,
  standardBoard,
  validateSetup,
} from '../lib/crazyRules.js'

const ENGINE_NAME = 'the computer'
const FINAL_RESULTS = new Set(['resignation', 'timeout', 'timeout-vs-insufficient'])
const DEFAULT_POSITION = { n: 8, board: standardBoard(8), turn: 'w' }
const ROLE_FROM_LETTER = { p: 'p', n: 'n', b: 'b', r: 'r', q: 'q' }

const newWorker = () =>
  new Worker(new URL('../lib/crazyAi.worker.js', import.meta.url), {
    type: 'module',
  })

/**
 * Captured pieces and material balance, measured against the position the game
 * started from (any mix of pieces can start, so there is no fixed "full army").
 * A piece beyond its starting count came from a promotion, which accounts for
 * one of that side's missing pawns.
 */
function crazyMaterial(startBoard, board) {
  const count = (b) => {
    const c = {
      w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
      b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    }
    for (const p of b) if (p && p.t !== 'k') c[p.c][p.t]++
    return c
  }
  const start = count(startBoard)
  const now = count(board)
  const lost = (color) => {
    const promoted = ['n', 'b', 'r', 'q'].reduce((sum, t) => sum + Math.max(0, now[color][t] - start[color][t]), 0)
    const list = []
    for (const t of ['p', 'n', 'b', 'r', 'q']) {
      const missing = start[color][t] - now[color][t] - (t === 'p' ? promoted : 0)
      if (missing > 0) list.push({ role: ROLE_FROM_LETTER[t], count: missing })
    }
    return list
  }
  const value = (c) => Object.entries(c).reduce((sum, [t, k]) => sum + (k * PIECE_VALUE[t]) / 100, 0)
  const net = Math.round(value(now.w) - value(now.b))
  const signed = (v) => (v > 0 ? `+${v}` : v < 0 ? `${v}` : '')
  return {
    capturedByWhite: lost('b'),
    capturedByBlack: lost('w'),
    whiteLabel: signed(net),
    blackLabel: signed(-net),
  }
}

export default function CrazyChess({ settings, setSettings }) {
  const [position, setPosition] = useLocalStorage('chess-lab:crazy-position:v1', DEFAULT_POSITION)
  const [initialPosition, setInitialPosition] = useState(position)
  const [phase, setPhase] = useState('setup') // 'setup' | 'playing'
  const [activeTool, setActiveTool] = useState(null) // null | 'eraser' | { role, color }
  const [selected, setSelected] = useState(-1)
  const [validationError, setValidationError] = useState(null)
  const [paletteGhost, setPaletteGhost] = useState(null)

  // The game: one entry per position, so undo just drops the last one.
  const [states, setStates] = useState([])
  const [records, setRecords] = useState([]) // [{ move, text }]
  const [redoStack, setRedoStack] = useState([]) // [{ state, record }]
  const [pendingPromotion, setPendingPromotion] = useState(null) // { from, to }
  const [resignedBy, setResignedBy] = useState(null)
  const [sessionId, setSessionId] = useState(0)
  const [dismissedResultKey, setDismissedResultKey] = useState(null)
  const [evaluation, setEvaluation] = useState(null)
  const [thinking, setThinking] = useState(false)

  const tierId = settings.difficultyTierId === 'custom' ? 'medium' : settings.difficultyTierId
  const humanColorLetter = settings.playerColor === 'white' ? 'w' : settings.playerColor === 'black' ? 'b' : null
  const state = states[states.length - 1]
  const startState = states[0]

  const resolvedTimeControl = useMemo(() => resolveTimeControl(settings.timeControl), [settings.timeControl])
  const clock = useClock({
    startMs: resolvedTimeControl?.startMs ?? 0,
    incrementMs: resolvedTimeControl?.incrementMs ?? 0,
  })
  const clockOn = phase === 'playing' && !!resolvedTimeControl

  const history = useMemo(() => states.map((s) => s.key), [states])
  const boardStatus = useMemo(() => (state ? gameStatus(state, history) : null), [state, history])

  const result = useMemo(() => {
    if (!state) return { over: false }
    if (resignedBy)
      return {
        over: true,
        reason: 'resignation',
        winner: opponent(resignedBy),
      }
    if (clockOn && clock.flagged) {
      const other = opponent(clock.flagged)
      const onlyKing = state.board.every((p) => !p || p.c !== other || p.t === 'k')
      if (onlyKing)
        return {
          over: true,
          reason: 'timeout-vs-insufficient',
          winner: null,
          flagged: clock.flagged,
        }
      return {
        over: true,
        reason: 'timeout',
        winner: other,
        flagged: clock.flagged,
      }
    }
    return boardStatus
  }, [state, resignedBy, clockOn, clock.flagged, boardStatus])

  // --- Clock ------------------------------------------------------------------

  const { stop: stopClock, switchTo: switchClockTo } = clock
  useEffect(() => {
    if (!clockOn || result.over || !state) stopClock()
    else switchClockTo(state.turn)
  }, [clockOn, result.over, state, sessionId, stopClock, switchClockTo])

  // --- Computer moves and evaluation ------------------------------------------

  const isEngineTurn =
    phase === 'playing' &&
    !!state &&
    !result.over &&
    !pendingPromotion &&
    (settings.playerColor === 'watch' ||
      (humanColorLetter !== null && state.turn !== humanColorLetter) ||
      (humanColorLetter !== null &&
        settings.engineMovesFirst &&
        states.length === 1 &&
        state.turn === humanColorLetter))

  const playMove = useCallback(
    (move) => {
      const current = states[states.length - 1]
      const next = applyMove(current, move)
      setStates((list) => [...list, next])
      setRecords((list) => [...list, { move, text: moveText(current, move) }])
      setRedoStack([])
      setSelected(-1)
      if (resolvedTimeControl) clock.onMoveMade(current.turn)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [states, resolvedTimeControl, clock.onMoveMade],
  )

  // Each request gets its own worker, terminated when the position changes, so a
  // stale search can never land on the board (or hold up the next one).
  useEffect(() => {
    if (!isEngineTurn) return undefined
    const worker = newWorker()
    let done = false
    worker.onmessage = (event) => {
      done = true
      setThinking(false)
      worker.terminate()
      const { move, score, mate } = event.data
      // The computer's own search doubles as the evaluation (e.g. in Watch mode).
      if (score !== null && score !== undefined) {
        const sign = state.turn === 'w' ? 1 : -1
        setEvaluation(mate ? { mate: mate * sign } : { cp: score * sign })
      }
      if (move) playMove(move)
    }
    setThinking(true)
    worker.postMessage({
      kind: 'move',
      state,
      timeMs: settings.movetimeMs,
      level: tierId,
    })
    return () => {
      worker.terminate()
      if (!done) setThinking(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEngineTurn, state, sessionId])

  useEffect(() => {
    if (phase !== 'playing' || !state || !settings.showEval) return undefined
    if (result.over) {
      if (result.reason === 'checkmate' || result.reason === 'no-pieces') {
        setEvaluation({ mate: result.winner === 'w' ? 1 : -1, final: true })
      } else if (!result.winner) {
        setEvaluation({ cp: 0 })
      }
      return undefined
    }
    if (isEngineTurn) return undefined
    const worker = newWorker()
    const turn = state.turn
    worker.onmessage = (event) => {
      worker.terminate()
      const { score, mate } = event.data
      const sign = turn === 'w' ? 1 : -1
      setEvaluation(mate ? { mate: mate * sign } : { cp: score * sign })
    }
    worker.postMessage({ kind: 'analyze', state, timeMs: 1200 })
    return () => worker.terminate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, state, settings.showEval, result.over, isEngineTurn])

  // --- Editor -------------------------------------------------------------------

  const updatePosition = (patch) => {
    setPosition((p) => ({ ...p, ...patch }))
    setValidationError(null)
  }

  // Functional updates throughout: a palette drag finishes in a window event
  // handler created when the drag began, so it must not use a stale position.
  const editBoard = (edit) => {
    setPosition((p) => {
      const board = p.board.slice()
      edit(board)
      return { ...p, board }
    })
    setValidationError(null)
  }

  const placeTool = (sq, tool) =>
    editBoard((board) => {
      if (tool === 'eraser') {
        board[sq] = null
      } else {
        const c = tool.color === 'white' ? 'w' : 'b'
        const t = ROLE_LETTER[tool.role]
        // One king per side at most: a new king replaces the old one.
        if (t === 'k') {
          const old = findKing(board, c)
          if (old >= 0) board[old] = null
        }
        board[sq] = makePiece(c, t)
      }
    })

  const handleEditorTap = (sq) => {
    if (activeTool) {
      placeTool(sq, activeTool)
      return
    }
    if (selected < 0) {
      if (position.board[sq]) setSelected(sq)
      return
    }
    if (selected !== sq) handleEditorDrop(selected, sq)
    setSelected(-1)
  }

  function handleEditorDrop(from, to) {
    editBoard((board) => {
      const piece = board[from]
      board[from] = null // dropped off the board: removed
      if (to !== null) board[to] = piece
    })
    setSelected(-1)
  }

  // Dragging a piece in from the palette (PiecePalette calls this once the
  // pointer has moved far enough to count as a drag).
  const handlePaletteDragStart = (piece, event) => {
    const isTouch = event.type.startsWith('touch')
    const point = (e) => (e.touches?.length ? e.touches[0] : (e.changedTouches?.[0] ?? e))
    const size = document.querySelector('.crazy-sq')?.offsetWidth ?? 48
    const url = getPieceIconUrl(settings.pieceSet, piece.color, piece.role)
    const show = (e) => {
      const p = point(e)
      setPaletteGhost({ url, x: p.clientX, y: p.clientY, size })
    }
    show(event)
    const onMove = (e) => {
      if (e.cancelable) e.preventDefault()
      show(e)
    }
    const onEnd = (e) => {
      window.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove)
      window.removeEventListener(isTouch ? 'touchend' : 'mouseup', onEnd)
      setPaletteGhost(null)
      const p = point(e)
      const sq = squareAtPoint(p.clientX, p.clientY)
      if (sq !== null) placeTool(sq, piece)
    }
    window.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, {
      passive: false,
    })
    window.addEventListener(isTouch ? 'touchend' : 'mouseup', onEnd)
  }

  const handleSize = (n) => {
    setPosition((p) => ({ ...p, n, board: resizeBoard(p.board, p.n, n) }))
    setSelected(-1)
    setValidationError(null)
  }

  // --- Game flow ----------------------------------------------------------------

  const beginSession = (startPosition) => {
    setActiveTool(null)
    setSelected(-1)
    setPendingPromotion(null)
    setResignedBy(null)
    setEvaluation(null)
    setStates([startPosition])
    setRecords([])
    setRedoStack([])
    clock.reset()
    setSessionId((k) => k + 1)
  }

  const handleStartGame = () => {
    const problem = validateSetup(position.n, position.board, position.turn)
    if (problem) {
      setValidationError(problem)
      return
    }
    setValidationError(null)
    setInitialPosition(position)
    beginSession(newGame(position.n, position.board, position.turn))
    setSettings((s) => ({
      ...s,
      orientation: s.playerColor === 'black' ? 'black' : 'white',
    }))
    setPhase('playing')
  }

  const handleRestart = () => beginSession(startState)

  const handleUndo = () => {
    // Against the computer, also take back its reply so it's your move again.
    const takingBackReply =
      settings.playerColor !== 'watch' && settings.playerColor !== 'human' && state.turn === humanColorLetter
    const drop = Math.min(takingBackReply ? 2 : 1, states.length - 1)
    if (drop <= 0) return
    const undone = []
    for (let i = 0; i < drop; i++) {
      undone.unshift({
        state: states[states.length - 1 - i],
        record: records[records.length - 1 - i],
      })
    }
    setRedoStack((stack) => [...undone, ...stack])
    setStates((list) => list.slice(0, list.length - drop))
    setRecords((list) => list.slice(0, list.length - drop))
    setSelected(-1)
    setPendingPromotion(null)
  }

  const handleRedo = () => {
    if (!redoStack.length) return
    const [next, ...rest] = redoStack
    setStates((list) => [...list, next.state])
    setRecords((list) => [...list, next.record])
    setRedoStack(rest)
    setSelected(-1)
  }

  const handleResign = () => {
    if (settings.playerColor === 'watch' || result.over) return
    setResignedBy(humanColorLetter ?? state.turn)
  }

  const handleReturnToEditor = () => {
    // Mid-game, carry the current position back to the editor; after the game
    // is over, go back to where it started instead.
    const source = result.over ? startState : state
    const next = {
      n: source.n,
      board: source.board.map((p) => (p ? { c: p.c, t: p.t, m: false } : null)),
      turn: source.turn,
    }
    setPosition(next)
    setInitialPosition(next)
    setPendingPromotion(null)
    setResignedBy(null)
    setSelected(-1)
    setPhase('setup')
  }

  // --- Moving pieces during a game --------------------------------------------

  const isHumanTurnNow =
    phase === 'playing' &&
    !!state &&
    !result.over &&
    !pendingPromotion &&
    !isEngineTurn &&
    settings.playerColor !== 'watch' &&
    (settings.playerColor === 'human' || state.turn === humanColorLetter)

  const legal = useMemo(() => (isHumanTurnNow ? (boardStatus?.moves ?? []) : []), [isHumanTurnNow, boardStatus])
  const dests = useMemo(() => {
    if (selected < 0 || !isHumanTurnNow) return null
    return new Set(legal.filter((m) => m.from === selected).map((m) => m.to))
  }, [selected, isHumanTurnNow, legal])

  const tryMove = (from, to) => {
    const options = legal.filter((m) => m.from === from && m.to === to)
    if (!options.length) return false
    if (options.some((m) => m.promo)) setPendingPromotion({ from, to })
    else playMove(options[0])
    setSelected(-1)
    return true
  }

  const handlePlayTap = (sq) => {
    if (!isHumanTurnNow) return
    if (selected >= 0 && selected !== sq && tryMove(selected, sq)) return
    const p = state.board[sq]
    setSelected(p && p.c === state.turn && sq !== selected ? sq : -1)
  }

  const handlePromotionPick = (letter) => {
    const move = legal.find(
      (m) => m.from === pendingPromotion.from && m.to === pendingPromotion.to && m.promo === letter,
    )
    setPendingPromotion(null)
    if (move) playMove(move)
  }
  const handlePromotionCancel = useCallback(() => setPendingPromotion(null), [])

  // --- Render -------------------------------------------------------------------

  const n = phase === 'playing' ? state.n : position.n
  const board = phase === 'playing' ? state.board : position.board
  const checkSq = phase === 'playing' && inCheck(state) ? findKing(state.board, state.turn) : -1
  const lastMove = phase === 'playing' ? records[records.length - 1]?.move : null
  const piecesTurnable = phase === 'playing' && settings.playerColor === 'human' && !result.over
  const facingBlack = piecesTurnable && state.turn === 'b'
  const material = phase === 'playing' ? crazyMaterial(startState.board, state.board) : null
  const kings = (c) => (position.board.some((p) => p && p.c === c && p.t === 'k') ? 'one king' : 'no king')

  const bannerInfo = result.over
    ? { message: describeResult(result).sentence, tone: 'result' }
    : checkSq >= 0
      ? { message: 'Check!', tone: 'warning' }
      : thinking
        ? { message: 'The computer is thinking…', tone: 'info' }
        : { message: null, tone: 'info' }

  const resultKey = phase === 'playing' && result.over ? `${sessionId}|${state.key}|${result.reason}` : null
  const handleCloseModal = useCallback(() => setDismissedResultKey(resultKey), [resultKey])
  const undoLocked = result.over && FINAL_RESULTS.has(result.reason)

  return (
    <main className={`app-main${phase === 'setup' ? ' app-main--setup' : ''}`}>
      <div className="board-column">
        <CapturedPiecesBar
          material={material}
          orientation={settings.orientation}
          pieceSet={settings.pieceSet}
          visible={phase === 'playing'}
          position="top"
        />
        <ClockDisplay clock={clock.clock} orientation={settings.orientation} visible={clockOn} />

        <div className="board-area">
          <EvalBar evaluation={evaluation} visible={phase === 'playing' && settings.showEval} />
          <div className="board-frame crazy-board-frame">
            <CrazyBoard
              n={n}
              board={board}
              orientation={settings.orientation}
              pieceSet={settings.pieceSet}
              selected={selected}
              dests={dests}
              showDests={settings.showDests}
              lastMove={lastMove}
              checkSq={checkSq}
              facingBlack={facingBlack}
              canDrag={(sq) =>
                phase === 'setup'
                  ? !activeTool && !!position.board[sq]
                  : isHumanTurnNow && state.board[sq]?.c === state.turn
              }
              onTap={phase === 'setup' ? handleEditorTap : handlePlayTap}
              onDrop={
                phase === 'setup'
                  ? handleEditorDrop
                  : (from, to) => {
                      if (to !== null) tryMove(from, to)
                    }
              }
            />
            {pendingPromotion && (
              <PromotionPicker
                color={state.turn}
                pieceSet={settings.pieceSet}
                facingBlack={facingBlack}
                onPick={handlePromotionPick}
                onCancel={handlePromotionCancel}
              />
            )}
          </div>
        </div>

        <CapturedPiecesBar
          material={material}
          orientation={settings.orientation}
          pieceSet={settings.pieceSet}
          visible={phase === 'playing'}
          position="bottom"
        />

        {phase === 'setup' && (
          <>
            <PiecePalette
              pieceSet={settings.pieceSet}
              activeTool={activeTool}
              onSelectTool={(tool) => {
                setSelected(-1)
                setActiveTool(tool)
              }}
              onEraserToggle={() => setActiveTool((t) => (t === 'eraser' ? null : 'eraser'))}
              onDragStart={handlePaletteDragStart}
            />
            <p className="hint-text">
              {activeTool
                ? activeTool === 'eraser'
                  ? 'Eraser on: tap pieces to remove them. Tap the eraser again to go back to moving pieces.'
                  : `Tap squares to place a ${activeTool.color} ${activeTool.role}${activeTool.role === 'king' ? ' (one per side: a new one replaces the old one)' : ' — as many as you like'}. Tap it again in the palette to go back to moving pieces.`
                : 'Drag pieces around, drag one in from the palette, or tap a palette piece and then tap squares to place it. Drag a piece off the board to remove it.'}
            </p>
          </>
        )}

        <div className="button-row board-actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() =>
              setSettings((s) => ({
                ...s,
                orientation: s.orientation === 'white' ? 'black' : 'white',
              }))
            }
          >
            Flip board
          </button>
        </div>

        {phase === 'playing' && (
          <GameStatusBanner message={bannerInfo.message} tone={bannerInfo.tone} thinking={thinking} />
        )}
      </div>

      {phase === 'setup' && (
        <aside className="side-panel side-panel--setup side-panel--left" aria-label="Position setup">
          <section className="panel-section" aria-label="Position editor">
            <h2 className="panel-heading">Position</h2>
            <div className="button-row">
              <button
                type="button"
                className="btn btn--preset btn--preset--standard"
                onClick={() => updatePosition({ board: standardBoard(position.n) })}
              >
                <span className="btn-icon" aria-hidden="true">
                  ♜
                </span>{' '}
                Standard position
              </button>
              <button
                type="button"
                className="btn btn--preset btn--preset--empty"
                onClick={() => updatePosition({ board: emptyBoard(position.n) })}
              >
                <span className="btn-icon" aria-hidden="true">
                  ▢
                </span>{' '}
                Empty board
              </button>
              <button
                type="button"
                className="btn btn--preset btn--preset--reset"
                onClick={() => updatePosition(initialPosition)}
              >
                <span className="btn-icon" aria-hidden="true">
                  ↺
                </span>{' '}
                Reset
              </button>
            </div>

            <fieldset className="field-group">
              <legend>Board size</legend>
              <label className="crazy-size">
                <input
                  type="range"
                  min={MIN_SIZE}
                  max={MAX_SIZE}
                  step={1}
                  value={position.n}
                  onChange={(e) => handleSize(Number(e.target.value))}
                  aria-label="Board size"
                />
                <span className="crazy-size__value">
                  {position.n}×{position.n}
                </span>
              </label>
            </fieldset>

            <fieldset className="field-group">
              <legend>Side to move</legend>
              <div className="segmented" role="radiogroup" aria-label="Side to move">
                {['w', 'b'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={position.turn === c}
                    className={`segmented__option${position.turn === c ? ' is-selected' : ''}`}
                    onClick={() => updatePosition({ turn: c })}
                  >
                    {c === 'w' ? 'White to move' : 'Black to move'}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="field-group">
              <legend>Crazy rules</legend>
              <p className="hint-text hint-text--muted">
                Any pieces, any amount: 20 pawns against 2 queens, 15 knights against 15 bishops. Pieces move the normal
                way. Each side has one king or none. With a king, you lose by checkmate; with no king, you lose when all
                your pieces are gone.
              </p>
              <p className="hint-text">
                White has {kings('w')} ({countPieces(position.board, 'w')} pieces) · Black has {kings('b')} (
                {countPieces(position.board, 'b')} pieces)
              </p>
            </fieldset>

            {validationError && (
              <p className="validation-error" role="alert">
                {validationError}
              </p>
            )}
          </section>
        </aside>
      )}

      <aside
        className={`side-panel${phase === 'setup' ? ' side-panel--setup side-panel--right' : ''}`}
        aria-label={phase === 'setup' ? 'Game setup' : undefined}
      >
        {phase === 'setup' && (
          <>
            <div className="panel-columns">
              <PlayerPanel
                playerColor={settings.playerColor}
                onChange={(playerColor) => setSettings((s) => ({ ...s, playerColor }))}
                engineMovesFirst={settings.engineMovesFirst}
                onEngineMovesFirstChange={(v) => setSettings((s) => ({ ...s, engineMovesFirst: v }))}
                sideToMove={position.turn}
                engineName={ENGINE_NAME}
              />
              <TimerPanel
                timeControl={settings.timeControl}
                onChange={(timeControl) => setSettings((s) => ({ ...s, timeControl }))}
              />
            </div>
            {settings.playerColor !== 'human' && (
              <DifficultyPanel
                tierId={tierId}
                onTierChange={(id) =>
                  setSettings((s) => ({
                    ...s,
                    difficultyTierId: id,
                    movetimeMs: getTier(id).defaultMovetimeMs,
                  }))
                }
                movetimeMs={settings.movetimeMs}
                onMovetimeChange={(ms) => setSettings((s) => ({ ...s, movetimeMs: ms }))}
                custom={settings.customDifficulty}
                onCustomChange={() => {}}
                allowCustom={false}
                showElo={false}
                note="Stockfish only plays normal 8×8 chess, so in Crazy chess Chess Lab's own computer plays instead. Higher levels look further ahead; lower ones sometimes play a random move on purpose."
              />
            )}
            <AppearancePanel
              pieceSet={settings.pieceSet}
              onChange={(pieceSet) => setSettings((s) => ({ ...s, pieceSet }))}
            />
            <button type="button" className="btn btn--primary btn--large" onClick={handleStartGame}>
              Start game
            </button>
          </>
        )}

        {phase === 'playing' && (
          <>
            <GameControls
              canUndo={states.length > 1 && !undoLocked}
              onUndo={handleUndo}
              canRedo={redoStack.length > 0 && !undoLocked}
              onRedo={handleRedo}
              onRestart={handleRestart}
              onResign={handleResign}
              canResign={settings.playerColor !== 'watch'}
              onReturnToEditor={handleReturnToEditor}
              gameOver={result.over}
              showDests={settings.showDests}
              onToggleShowDests={(v) => setSettings((s) => ({ ...s, showDests: v }))}
              showEval={settings.showEval}
              onToggleShowEval={(v) => setSettings((s) => ({ ...s, showEval: v }))}
              showHistory={settings.showHistory}
              onToggleShowHistory={(v) => setSettings((s) => ({ ...s, showHistory: v }))}
              evalLabel="Show evaluation"
            />
            <MoveHistory
              history={records.map((r) => r.text)}
              startFen={`8/8/8/8/8/8/8/8 ${startState.turn} - - 0 1`}
              visible={settings.showHistory}
            />
          </>
        )}
      </aside>

      {paletteGhost && (
        <img
          className="crazy-ghost"
          src={paletteGhost.url}
          alt=""
          style={{
            left: paletteGhost.x,
            top: paletteGhost.y,
            width: paletteGhost.size,
            height: paletteGhost.size,
          }}
        />
      )}

      <GameOverModal
        open={resultKey !== null && dismissedResultKey !== resultKey}
        result={result}
        onClose={handleCloseModal}
        onNewGame={handleRestart}
        onMainMenu={handleReturnToEditor}
      />
    </main>
  )
}
