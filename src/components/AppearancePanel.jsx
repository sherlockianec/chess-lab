const SETS = [
  { id: 'classic', label: 'Classic', hint: 'The familiar black-and-white pieces.' },
  {
    id: 'newfigures',
    label: 'New Figures',
    hint: 'A redrawn minimalist set with domed king, star finials and a fortress-tower rook.',
  },
  { id: 'uzbek', label: 'Uzbek Lab', hint: 'Classic shapes woven from Uzbek adras (White) and atlas (Black) silk patterns.' },
]

/** The piece-set picker, shared by Classic and Crazy chess. */
export default function AppearancePanel({ pieceSet, onChange }) {
  return (
    <section className="panel-section" aria-label="Appearance">
      <h2 className="panel-heading">Appearance</h2>
      <fieldset className="field-group">
        <legend>Piece set</legend>
        <div className="segmented" role="radiogroup" aria-label="Piece set">
          {SETS.map((set) => (
            <button
              key={set.id}
              type="button"
              role="radio"
              aria-checked={pieceSet === set.id}
              className={`segmented__option${pieceSet === set.id ? ' is-selected' : ''}`}
              onClick={() => onChange(set.id)}
            >
              {set.label}
            </button>
          ))}
        </div>
        <p className="hint-text hint-text--muted">{SETS.find((set) => set.id === pieceSet)?.hint ?? ''}</p>
      </fieldset>
    </section>
  )
}
