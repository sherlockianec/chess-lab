const OPTIONS = [
  { id: 'white', label: 'White' },
  { id: 'black', label: 'Black' },
  { id: 'human', label: '2 Players' },
  { id: 'watch', label: 'Watch' },
]

/**
 * `sideToMove` ('w' | 'b') is who moves first in the position being set up. The
 * "Stockfish plays your first move" option only does anything when that's the
 * human's own color, so it's only offered then.
 */
export default function PlayerPanel({
  playerColor,
  onChange,
  engineMovesFirst,
  onEngineMovesFirstChange,
  sideToMove,
  engineName = 'Stockfish',
}) {
  const humanMovesFirst =
    (playerColor === 'white' && sideToMove === 'w') || (playerColor === 'black' && sideToMove === 'b')

  return (
    <section className="panel-section" aria-label="Player">
      <h2 className="panel-heading">Player</h2>
      <div className="segmented" role="radiogroup" aria-label="Choose game mode">
        {OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={playerColor === opt.id}
            className={`segmented__option${playerColor === opt.id ? ' is-selected' : ''}`}
            onClick={() => onChange(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {playerColor === 'human' && (
        <p className="hint-text">
          Two people, one device — no computer involved. The board stays put; the pieces turn to face whoever's move it
          is.
        </p>
      )}
      {playerColor === 'watch' && (
        <p className="hint-text">{engineName[0].toUpperCase() + engineName.slice(1)} plays both sides.</p>
      )}
      {humanMovesFirst && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={engineMovesFirst}
            onChange={(e) => onEngineMovesFirstChange(e.target.checked)}
          />
          Let {engineName} play your first move for you
        </label>
      )}
    </section>
  )
}
