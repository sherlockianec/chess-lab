import { useEffect, useMemo, useRef, useState } from 'react'
import EvalGraph from './EvalGraph.jsx'
import MoveQualityBadge from './MoveQualityBadge.jsx'
import { MOVE_QUALITY_ORDER, qualityInfo, summarizeByColor } from '../lib/moveClassification.js'
import { pairMoves } from '../lib/moveList.js'

export default function ReviewPanel({
  positions,
  index,
  evals,
  classifications,
  headers,
  analyzing,
  onGoTo,
  onPrev,
  onNext,
  onExit,
  onExportPgn,
}) {
  const [copyLabel, setCopyLabel] = useState('Copy PGN')
  const currentMoveRef = useRef(null)
  const listRef = useRef(null)
  const sanList = positions.slice(1).map((p) => p.san)

  const summary = useMemo(() => summarizeByColor(positions, classifications), [positions, classifications])
  const currentMoveQuality = classifications[index]

  useEffect(() => {
    // Scroll only the move list itself. scrollIntoView() would also scroll the
    // whole page on mobile (the list sits below the fold), which made the
    // Prev/Next buttons jump away from under the thumb.
    const list = listRef.current
    const el = currentMoveRef.current
    if (!list || !el) return
    const l = list.getBoundingClientRect()
    const e = el.getBoundingClientRect()
    if (e.top < l.top) list.scrollTop -= l.top - e.top
    else if (e.bottom > l.bottom) list.scrollTop += e.bottom - l.bottom
  }, [index])

  // Keyboard stepping: Left/Right = previous/next move, Home/End = first/last position.
  // Ignored while typing in a field, and when a modifier key is held (browser shortcuts).
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (e.key === 'ArrowLeft') onPrev()
      else if (e.key === 'ArrowRight') onNext()
      else if (e.key === 'Home') onGoTo(0)
      else if (e.key === 'End') onGoTo(positions.length - 1)
      else return
      e.preventDefault() // stop the arrow keys from scrolling the page or moving a focused slider
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onPrev, onNext, onGoTo, positions.length])

  // Numbered from the game's real starting position: a game set up in the editor
  // (or a PGN with a FEN header) can begin mid-game and with Black to move.
  const pairs = pairMoves(sanList, positions[0].fen)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(onExportPgn())
      setCopyLabel('Copied!')
    } catch {
      setCopyLabel('Copy failed')
    }
    setTimeout(() => setCopyLabel('Copy PGN'), 1500)
  }

  const summaryRows = MOVE_QUALITY_ORDER.filter((key) => summary.w[key] || summary.b[key])

  return (
    <>
      <section className="panel-section">
        <h2 className="panel-heading">Game review</h2>
        {headers && (headers.White || headers.Black) && (
          <p className="hint-text">
            {headers.White || 'White'} vs {headers.Black || 'Black'}
            {headers.Result && headers.Result !== '*' ? ` · ${headers.Result}` : ''}
          </p>
        )}
        <EvalGraph
          evals={evals}
          positionCount={positions.length}
          currentIndex={index}
          onSelect={onGoTo}
          analyzing={analyzing}
        />
        <div className="current-move-quality">
          {index === 0 ? (
            <span className="hint-text hint-text--muted">Starting position</span>
          ) : currentMoveQuality ? (
            <>
              <MoveQualityBadge classification={currentMoveQuality} />
              <span className="hint-text hint-text--muted">
                {positions[index].san} ·{' '}
                {currentMoveQuality.lossCp === 0 ? 'no loss' : `${(currentMoveQuality.lossCp / 100).toFixed(2)} lost`}
              </span>
            </>
          ) : (
            <span className="hint-text hint-text--muted">Analyzing this move…</span>
          )}
        </div>
        <div className="review-nav" role="group" aria-label="Step through moves (or use the left and right arrow keys)">
          <button type="button" className="btn btn--ghost" onClick={onPrev} disabled={index === 0}>
            ◂ Prev
          </button>
          <button type="button" className="btn btn--ghost" onClick={onNext} disabled={index === positions.length - 1}>
            Next ▸
          </button>
        </div>
        <p className="hint-text hint-text--muted review-keys-hint">Tip: use the ← → arrow keys to step through moves.</p>
      </section>

      {summaryRows.length > 0 && (
        <section className="panel-section">
          <h2 className="panel-heading">Move quality</h2>
          <table className="quality-summary">
            <thead>
              <tr>
                <th scope="col"></th>
                <th scope="col">White</th>
                <th scope="col">Black</th>
              </tr>
            </thead>
            <tbody>
              {summaryRows.map((key) => (
                <tr key={key}>
                  <th scope="row">
                    <MoveQualityBadge classification={qualityInfo(key)} size="sm" />
                  </th>
                  <td>{summary.w[key] || 0}</td>
                  <td>{summary.b[key] || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="panel-section move-history">
        <h2 className="panel-heading">Moves</h2>
        {pairs.length === 0 ? (
          <p className="hint-text">No moves in this game.</p>
        ) : (
          <ol ref={listRef} className="move-history__list move-history__list--review">
            {pairs.map((p) => (
              <li key={p.number} ref={index === p.white?.ply || index === p.black?.ply ? currentMoveRef : null}>
                <span className="move-history__num">{p.number}.</span>
                {p.white ? (
                  <>
                    <button
                      type="button"
                      className={`move-history__move${index === p.white.ply ? ' is-current' : ''}`}
                      onClick={() => onGoTo(p.white.ply)}
                    >
                      {p.white.san}
                    </button>
                    <MoveQualityBadge classification={classifications[p.white.ply]} size="sm" />
                  </>
                ) : (
                  <span className="move-history__move move-history__move--placeholder" aria-hidden="true">
                    …
                  </span>
                )}
                {p.black && (
                  <>
                    <button
                      type="button"
                      className={`move-history__move${index === p.black.ply ? ' is-current' : ''}`}
                      onClick={() => onGoTo(p.black.ply)}
                    >
                      {p.black.san}
                    </button>
                    <MoveQualityBadge classification={classifications[p.black.ply]} size="sm" />
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="panel-section">
        <div className="button-row">
          <button type="button" className="btn btn--ghost" onClick={handleCopy}>
            {copyLabel}
          </button>
        </div>
        <button type="button" className="btn btn--primary btn--large btn--inline" onClick={onExit}>
          Back to setup
        </button>
      </section>
    </>
  )
}
