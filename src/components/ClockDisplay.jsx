import { useEffect, useState } from 'react'
import { formatClock } from '../lib/timeControl.js'
import { timeLeft } from '../hooks/useClock.js'

const LOW_TIME_MS = 10000

/**
 * The two clocks, arranged to match the board orientation. Ticks on its own
 * while a clock is running, so only this small component re-renders every
 * tenth of a second rather than the whole app.
 */
export default function ClockDisplay({ clock, orientation, visible }) {
  const [now, setNow] = useState(() => Date.now())
  const running = visible && !!clock.active

  useEffect(() => {
    if (!running) return undefined
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [running])

  if (!visible) return null

  // A stopped clock shows its stored time exactly; a running one counts down from
  // the moment it started (taking whichever is later of the last tick and the
  // last hand-over, so a fresh hand-over never shows a stale tick).
  const at = clock.active ? Math.max(now, clock.since ?? 0) : now
  const topColor = orientation === 'white' ? 'b' : 'w'
  const bottomColor = orientation === 'white' ? 'w' : 'b'

  const renderClock = (color) => {
    const ms = timeLeft(clock, color, at)
    const classes = ['clock']
    if (clock.active === color) classes.push('is-active')
    if (clock.flagged === color) classes.push('is-flagged')
    else if (ms < LOW_TIME_MS) classes.push('is-low')
    return (
      <div key={color} className={classes.join(' ')}>
        <span className="clock__label">{color === 'w' ? 'White' : 'Black'}</span>
        <span className="clock__time">{formatClock(ms)}</span>
      </div>
    )
  }

  return (
    <div className="clock-pair">
      {renderClock(topColor)}
      {renderClock(bottomColor)}
    </div>
  )
}
