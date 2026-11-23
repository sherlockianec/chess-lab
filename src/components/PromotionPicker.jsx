import { useEffect } from 'react'
import { getPieceIconUrl } from '../lib/pieceIcons.js'

// `letter` is what chess.js expects -- not simply the role's first letter, which
// for the knight would be "k" (the king) and made under-promoting to a knight
// silently fail.
const CHOICES = [
  { role: 'queen', letter: 'q', label: 'Queen' },
  { role: 'rook', letter: 'r', label: 'Rook' },
  { role: 'bishop', letter: 'b', label: 'Bishop' },
  { role: 'knight', letter: 'n', label: 'Knight' },
]

/** Small modal asking which piece a pawn should promote to. `color` is 'w' | 'b'. Escape cancels. */
export default function PromotionPicker({ color, pieceSet, facingBlack = false, onPick, onCancel }) {
  const fullColor = color === 'w' ? 'white' : 'black'

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div className="promotion-overlay" role="dialog" aria-modal="true" aria-label="Choose promotion piece" onClick={onCancel}>
      <div className={`promotion-panel${facingBlack ? ' promotion-panel--facing-black' : ''}`} onClick={(event) => event.stopPropagation()}>
        {CHOICES.map(({ role, letter, label }) => (
          <button
            key={role}
            type="button"
            className="promotion-choice"
            onClick={() => onPick(letter)}
            aria-label={`Promote to ${label}`}
            autoFocus={role === 'queen'}
          >
            <img src={getPieceIconUrl(pieceSet, fullColor, role)} alt="" draggable={false} />
          </button>
        ))}
      </div>
    </div>
  )
}
