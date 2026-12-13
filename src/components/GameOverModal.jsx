import { useEffect, useRef } from 'react'
import { describeResult } from '../lib/result.js'

export default function GameOverModal({ open, result, onClose, onNewGame, onAnalyze, onMainMenu }) {
  const primaryRef = useRef(null)
  const visible = open && !!result?.over

  // Focus starts on the main action so keyboard users land inside the dialog
  // rather than somewhere behind the overlay; Escape closes it.
  useEffect(() => {
    if (visible) primaryRef.current?.focus()
  }, [visible])

  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, onClose])

  if (!visible) return null
  const { headline, detail } = describeResult(result)

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="game-over-headline" onClick={onClose}>
      <div className="modal-panel" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <p className="modal-kicker">Game over</p>
        <h2 className="modal-headline" id="game-over-headline">
          {headline}
        </h2>
        {detail && <p className="modal-detail">{detail}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn--primary" onClick={onNewGame} ref={primaryRef}>
            New game
          </button>
          {onAnalyze && (
            <button type="button" className="btn btn--ghost" onClick={onAnalyze}>
              Analyze game
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={onMainMenu}>
            Main menu
          </button>
        </div>
      </div>
    </div>
  )
}
