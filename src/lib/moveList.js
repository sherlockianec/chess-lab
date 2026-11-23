import { fenMoveNumber, fenTurn } from './fen.js'

/**
 * Group a list of SAN moves into numbered rows for display, starting from
 * whatever position the game began in. A game set up in the editor (or a PGN
 * with a FEN header) can start on any move number and with Black to move, in
 * which case the first row is "12. … Nf6" rather than assuming 1. White.
 *
 * Returns [{ number, white: { ply, san } | null, black: { ply, san } | null }],
 * where `ply` is 1-based (ply N is the move that produced position N).
 */
export function pairMoves(sanList, startFen) {
  const rows = []
  let number = fenMoveNumber(startFen)
  let row = null
  let color = fenTurn(startFen)

  sanList.forEach((san, i) => {
    const entry = { ply: i + 1, san }
    if (color === 'w') {
      row = { number, white: entry, black: null }
      rows.push(row)
      color = 'b'
    } else {
      if (!row) {
        row = { number, white: null, black: null }
        rows.push(row)
      }
      row.black = entry
      row = null
      number += 1
      color = 'w'
    }
  })

  return rows
}
