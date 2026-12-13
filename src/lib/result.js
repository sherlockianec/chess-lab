// How a finished game is described in the UI (status banner and game-over
// dialog), and its PGN result tag. `result` is { over, reason, winner }, with
// winner 'w' | 'b' | null.

const NAME = { w: 'White', b: 'Black' }

/** Returns { headline, detail, sentence } for a finished game, or null while it's still going. */
export function describeResult(result) {
  if (!result?.over) return null
  const winner = NAME[result.winner] ?? null
  const loser = result.winner === 'w' ? 'Black' : 'White'
  switch (result.reason) {
    case 'checkmate':
      return { headline: `${winner} wins`, detail: 'by checkmate', sentence: `Checkmate — ${winner} wins.` }
    case 'stalemate':
      return { headline: 'Draw', detail: 'by stalemate', sentence: 'Stalemate — draw.' }
    case 'insufficient-material':
      return {
        headline: 'Draw',
        detail: 'insufficient material to checkmate',
        sentence: 'Draw — insufficient material to checkmate.',
      }
    case 'repetition':
      return { headline: 'Draw', detail: 'threefold repetition', sentence: 'Draw — threefold repetition.' }
    case 'fifty-move':
      return { headline: 'Draw', detail: 'fifty-move rule', sentence: 'Draw — fifty-move rule.' }
    case 'no-pieces':
      return {
        headline: `${winner} wins`,
        detail: `${loser} has no pieces left`,
        sentence: `${loser} has no pieces left — ${winner} wins.`,
      }
    case 'kings-only':
      return { headline: 'Draw', detail: 'only the kings are left', sentence: 'Draw — only the kings are left.' }
    case 'resignation':
      return { headline: `${winner} wins`, detail: `${loser} resigned`, sentence: `${loser} resigned — ${winner} wins.` }
    case 'timeout':
      return { headline: `${winner} wins`, detail: 'on time', sentence: `Time forfeit — ${winner} wins.` }
    case 'timeout-vs-insufficient': {
      const flagged = NAME[result.flagged] ?? 'One side'
      return {
        headline: 'Draw',
        detail: `${flagged} ran out of time, but the opponent has no pieces left to checkmate with`,
        sentence: `Draw — ${flagged} ran out of time, but a lone king can't checkmate.`,
      }
    }
    default:
      return { headline: 'Game over', detail: '', sentence: 'Game over.' }
  }
}

export function pgnResultTag(result) {
  if (!result?.over) return '*'
  if (result.winner === 'w') return '1-0'
  if (result.winner === 'b') return '0-1'
  return '1/2-1/2'
}

/**
 * True when `color` has nothing but its king left — the one case where it can't
 * possibly deliver checkmate whatever the opponent does, so the opponent running
 * out of time is a draw rather than a loss (FIDE Laws, article 6.9).
 */
export function hasOnlyKing(fen, color) {
  const placement = String(fen).split(' ')[0]
  const pieces = color === 'w' ? /[PNBRQ]/ : /[pnbrq]/
  return !pieces.test(placement)
}
