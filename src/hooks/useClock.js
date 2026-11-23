import { useCallback, useEffect, useRef, useState } from 'react'

const idle = (startMs) => ({ base: { w: startMs, b: startMs }, active: null, since: null, flagged: null })

/** Milliseconds `color` has left at wall-clock time `now`, given a clock state from useClock(). */
export function timeLeft(clock, color, now = Date.now()) {
  const base = clock.base[color]
  return clock.active === color && clock.since != null ? Math.max(0, base - (now - clock.since)) : base
}

/**
 * A two-sided chess clock.
 *
 * The state only changes when something actually happens on the board — a move,
 * a hand-over, a flag — rather than on every tick: it records each side's time
 * as of the moment its clock last started (`base`), which side is running
 * (`active`) and since when (`since`). Remaining time is always derived from
 * Date.now(), so it stays exact even when the browser throttles timers in a
 * background tab, and the display ticks on its own (see ClockDisplay) instead of
 * re-rendering the whole app ten times a second.
 *
 * The caller drives it explicitly: reset() for a new game, switchTo(color) to
 * hand the running clock to a side (game start, undo/redo), onMoveMade(color)
 * right after that side completes a move (adds increment, hands the clock to the
 * other side), and stop() once the game is over.
 */
export function useClock({ startMs, incrementMs }) {
  const [clock, setClock] = useState(() => idle(startMs))
  // Latest state, readable synchronously by the callbacks below (several of them
  // can run in the same tick — e.g. a move immediately followed by the game ending).
  const clockRef = useRef(clock)
  const settingsRef = useRef({ startMs, incrementMs })
  useEffect(() => {
    settingsRef.current = { startMs, incrementMs }
  }, [startMs, incrementMs])

  const commit = useCallback((next) => {
    clockRef.current = next
    setClock(next)
  }, [])

  /** Stops the running side's clock at `now`, charging it the time it used. Always returns a fresh `base`. */
  const settle = (c, now) => {
    if (!c.active || c.since == null) return { base: { ...c.base }, out: false }
    const left = c.base[c.active] - (now - c.since)
    return { base: { ...c.base, [c.active]: Math.max(0, left) }, out: left <= 0 }
  }

  // Flag fall: wake up exactly when the running side would run out.
  useEffect(() => {
    if (!clock.active || clock.flagged) return undefined
    const id = setTimeout(() => {
      const c = clockRef.current
      if (!c.active || c.flagged) return
      const { base, out } = settle(c, Date.now())
      if (out) commit({ base, active: null, since: null, flagged: c.active })
      else commit({ ...c }) // woke up a little early; re-arm from fresh state
    }, Math.max(0, timeLeft(clock, clock.active)) + 5)
    return () => clearTimeout(id)
  }, [clock, commit])

  const reset = useCallback(() => commit(idle(settingsRef.current.startMs)), [commit])

  /** Hand the clock to `color` (or to nobody, with null), charging whoever was running until now. */
  const switchTo = useCallback(
    (color) => {
      const c = clockRef.current
      if (c.flagged || c.active === color) return
      const now = Date.now()
      const { base, out } = settle(c, now)
      if (out) commit({ base, active: null, since: null, flagged: c.active })
      else commit({ base, active: color, since: color ? now : null, flagged: null })
    },
    [commit],
  )

  const stop = useCallback(() => switchTo(null), [switchTo])

  const onMoveMade = useCallback(
    (mover) => {
      const c = clockRef.current
      if (c.flagged) return
      const now = Date.now()
      const { base, out } = settle(c, now)
      // A move that arrives after the mover's time has already run out (between
      // two timer wake-ups) doesn't save them.
      if (out && c.active === mover) {
        commit({ base, active: null, since: null, flagged: mover })
        return
      }
      base[mover] += settingsRef.current.incrementMs || 0
      const next = mover === 'w' ? 'b' : 'w'
      commit({ base, active: next, since: now, flagged: null })
    },
    [commit],
  )

  return {
    clock,
    activeColor: clock.active,
    flagged: clock.flagged,
    reset,
    switchTo,
    stop,
    onMoveMade,
  }
}
