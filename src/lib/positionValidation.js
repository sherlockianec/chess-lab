import { Chess } from 'chess.js'
import { sanitizeCastling } from './fen.js'

const STARTING_COUNTS = { q: 1, r: 2, b: 2, n: 2 }
const COLOR_NAME = { w: 'White', b: 'Black' }

function countPieces(placement) {
  const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 } }
  for (const ch of placement) {
    const lower = ch.toLowerCase()
    if (!(lower in counts.w)) continue
    counts[ch === lower ? 'b' : 'w'][lower]++
  }
  return counts
}

/**
 * Piece counts no real game can reach: more than 8 pawns, more than 16 pieces, or
 * more promoted pieces than there are missing pawns to have promoted. Besides being
 * illegal, these are positions Stockfish can't handle (it simply reports no move
 * once the board holds more pieces than its evaluation network has room for).
 */
function materialError(placement) {
  const counts = countPieces(placement)
  for (const color of ['w', 'b']) {
    const c = counts[color]
    const name = COLOR_NAME[color]
    const total = c.p + c.n + c.b + c.r + c.q + c.k
    if (c.p > 8) return `${name} has ${c.p} pawns — a side can have at most 8.`
    if (total > 16) return `${name} has ${total} pieces — a side can have at most 16.`
    const promoted = Object.entries(STARTING_COUNTS).reduce((sum, [role, start]) => sum + Math.max(0, c[role] - start), 0)
    if (promoted > 8 - c.p) {
      return `${name} has more extra queens, rooks, bishops or knights than missing pawns could have promoted into.`
    }
  }
  return null
}

/**
 * Validate a FEN before letting the user start a game from it.
 *
 * chess.js's own loader already rejects most of what makes a position illegal —
 * malformed ranks, a missing king, two kings of the same color, pawns on the back
 * rank, a bad move counter — and throws a specific, readable message for each one,
 * so we surface that message directly rather than re-deriving it.
 *
 * On top of that this checks what chess.js doesn't: that the side who just moved
 * didn't leave their own king in check, and that the piece counts are possible.
 * Castling rights the position can't actually have are dropped rather than passed
 * on — see sanitizeCastling() for why that matters to the engine.
 */
export function validatePosition(fen) {
  let chess
  try {
    chess = new Chess(sanitizeCastling(fen))
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.replace(/^Invalid FEN: /, 'Invalid position: ') : 'Invalid position.' }
  }

  const sideToMove = chess.turn()
  const opponent = sideToMove === 'w' ? 'b' : 'w'
  const opponentKingSquares = chess.findPiece({ type: 'k', color: opponent })

  if (opponentKingSquares[0] && chess.isAttacked(opponentKingSquares[0], sideToMove)) {
    const opponentName = COLOR_NAME[opponent]
    const moverName = COLOR_NAME[sideToMove]
    return {
      ok: false,
      error: `${opponentName}'s king is already in check, but it's ${moverName} to move. Whoever just moved would have had to leave their own king in check — fix the position or whose turn it is.`,
    }
  }

  const tooMuchMaterial = materialError(chess.fen().split(' ')[0])
  if (tooMuchMaterial) return { ok: false, error: tooMuchMaterial }

  return { ok: true, fen: chess.fen() }
}
