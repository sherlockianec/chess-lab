import { useState } from 'react'
import {
  EMPTY_FEN,
  START_FEN,
  buildFen,
  deriveCastlingRights,
  hasCastlingRight,
  normalizeFenInput,
  parseFen,
  possibleEpSquares,
  withCastlingRight,
} from '../lib/fen.js'

const CASTLING_OPTIONS = [
  { letter: 'K', label: 'White O-O', needs: 'the white king on e1 and a white rook on h1' },
  { letter: 'Q', label: 'White O-O-O', needs: 'the white king on e1 and a white rook on a1' },
  { letter: 'k', label: 'Black O-O', needs: 'the black king on e8 and a black rook on h8' },
  { letter: 'q', label: 'Black O-O-O', needs: 'the black king on e8 and a black rook on a8' },
]

export default function PositionEditor({ fen, onChange, onResetToInitial, validationError }) {
  const parsed = parseFen(fen)
  const possibleCastling = deriveCastlingRights(parsed.placement)
  const [fenDraft, setFenDraft] = useState(fen)
  const [syncedFen, setSyncedFen] = useState(fen)
  const [loadError, setLoadError] = useState(null)
  const [copyLabel, setCopyLabel] = useState('Copy FEN')

  // Keep the editable FEN textbox following the real position whenever the
  // position changes from anywhere else (board edits, presets, toggles). Done
  // while rendering rather than in an effect, so the box never shows a stale
  // value for a frame.
  if (fen !== syncedFen) {
    setSyncedFen(fen)
    setFenDraft(fen)
    setLoadError(null)
  }

  const setField = (patch) => onChange(buildFen({ ...parsed, ...patch }))

  const handleTurnChange = (turn) => {
    // A stale en-passant square for the wrong side to move is almost always
    // meaningless, so clear it whenever the side to move changes.
    setField({ turn, ep: '-' })
  }

  const handleLoadFen = () => {
    const result = normalizeFenInput(fenDraft)
    if (!result.ok) {
      setLoadError(result.error)
      return
    }
    setLoadError(null)
    onChange(result.fen)
    // Show the normalized form even if it happens to equal the current position.
    setFenDraft(result.fen)
  }

  const handleCopyFen = async () => {
    try {
      await navigator.clipboard.writeText(fen)
      setCopyLabel('Copied!')
    } catch {
      setCopyLabel('Copy failed')
    }
    setTimeout(() => setCopyLabel('Copy FEN'), 1500)
  }

  return (
    <section className="panel-section" aria-label="Position editor">
      <h2 className="panel-heading">Position</h2>

      <div className="button-row">
        <button type="button" className="btn btn--preset btn--preset--standard" onClick={() => onChange(START_FEN)}>
          <span className="btn-icon" aria-hidden="true">♜</span> Standard position
        </button>
        <button type="button" className="btn btn--preset btn--preset--empty" onClick={() => onChange(EMPTY_FEN)}>
          <span className="btn-icon" aria-hidden="true">▢</span> Empty board
        </button>
        <button type="button" className="btn btn--preset btn--preset--reset" onClick={onResetToInitial}>
          <span className="btn-icon" aria-hidden="true">↺</span> Reset
        </button>
      </div>

      <fieldset className="field-group">
        <legend>Side to move</legend>
        <div className="segmented" role="radiogroup" aria-label="Side to move">
          <button
            type="button"
            role="radio"
            aria-checked={parsed.turn === 'w'}
            className={`segmented__option${parsed.turn === 'w' ? ' is-selected' : ''}`}
            onClick={() => handleTurnChange('w')}
          >
            White to move
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={parsed.turn === 'b'}
            className={`segmented__option${parsed.turn === 'b' ? ' is-selected' : ''}`}
            onClick={() => handleTurnChange('b')}
          >
            Black to move
          </button>
        </div>
      </fieldset>

      <fieldset className="field-group">
        <legend>Castling rights</legend>
        <div className="checkbox-grid">
          {CASTLING_OPTIONS.map(({ letter, label, needs }) => {
            const possible = hasCastlingRight(possibleCastling, letter)
            return (
              <label
                key={letter}
                className={`checkbox-label${possible ? '' : ' is-disabled'}`}
                title={possible ? undefined : `Needs ${needs}.`}
              >
                <input
                  type="checkbox"
                  disabled={!possible}
                  checked={possible && hasCastlingRight(parsed.castling, letter)}
                  onChange={(e) => setField({ castling: withCastlingRight(parsed.castling, letter, e.target.checked) })}
                />
                {label}
              </label>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="field-group">
        <legend>En passant target</legend>
        <label className="sr-only" htmlFor="ep-square">
          En passant target square
        </label>
        <select id="ep-square" value={parsed.ep} onChange={(e) => setField({ ep: e.target.value })}>
          <option value="-">None</option>
          {possibleEpSquares(parsed.turn).map((sq) => (
            <option key={sq} value={sq}>
              {sq}
            </option>
          ))}
        </select>
      </fieldset>

      <fieldset className="field-group">
        <legend>FEN</legend>
        <label className="sr-only" htmlFor="fen-input">
          FEN string
        </label>
        <textarea
          id="fen-input"
          className="fen-input"
          rows={2}
          value={fenDraft}
          onChange={(e) => {
            setFenDraft(e.target.value)
            setLoadError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              handleLoadFen()
            }
          }}
          spellCheck={false}
          aria-invalid={!!loadError}
          aria-describedby={loadError ? 'fen-load-error' : undefined}
        />
        <div className="button-row">
          <button type="button" className="btn btn--ghost" onClick={handleLoadFen}>
            Load FEN
          </button>
          <button type="button" className="btn btn--ghost" onClick={handleCopyFen}>
            {copyLabel}
          </button>
        </div>
        {loadError && (
          <p className="validation-error" id="fen-load-error" role="alert">
            {loadError}
          </p>
        )}
      </fieldset>

      {validationError && (
        <p className="validation-error" role="alert">
          {validationError}
        </p>
      )}
    </section>
  )
}
