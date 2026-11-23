import { useEffect, useMemo, useRef } from 'react'
import { pairMoves } from '../lib/moveList.js'

export default function MoveHistory({ history, startFen, visible }) {
  const listRef = useRef(null)
  const rows = useMemo(() => pairMoves(history, startFen), [history, startFen])

  // Keep the latest moves in view by default -- scroll to the bottom whenever a
  // move is added, the same way a chat or log view behaves. The person can still
  // scroll up freely to review earlier moves; the next move just resets to the
  // bottom again, which is the expected "log" behavior rather than fighting it.
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [history.length, visible])

  if (!visible) return null

  return (
    <section className="panel-section move-history" aria-label="Move history">
      <h2 className="panel-heading">Moves</h2>
      {rows.length === 0 ? (
        <p className="hint-text">No moves yet.</p>
      ) : (
        <ol className="move-history__list" ref={listRef}>
          {rows.map((row) => (
            <li key={row.number}>
              <span className="move-history__num">{row.number}.</span>
              <span className="move-history__san">{row.white ? row.white.san : '…'}</span>
              <span className="move-history__san">{row.black?.san ?? ''}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
