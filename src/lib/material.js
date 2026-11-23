// Captured-piece tracking: derived entirely from the current placement (how
// many of each piece type are missing compared to a full starting army), not
// from replaying capture events -- so it works identically for live play,
// review, and a pasted PGN's arbitrary starting position.

const STARTING_COUNTS = { p: 8, n: 2, b: 2, r: 2, q: 1 }
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 }
const VALUE_ORDER = ['p', 'n', 'b', 'r', 'q']

export const ROLE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' }

function countsFromPlacement(placement) {
  const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } }
  for (const ch of placement) {
    const lower = ch.toLowerCase()
    if (lower === 'k' || !(lower in counts.w)) continue
    const color = ch === lower ? 'b' : 'w'
    counts[color][lower]++
  }
  return counts
}

const materialValue = (counts) => VALUE_ORDER.reduce((sum, role) => sum + counts[role] * PIECE_VALUES[role], 0)

/**
 * What one side has lost, by role. A piece *beyond* the starting count (a second
 * queen, a third knight) can only have come from a promotion, and each of those
 * accounts for one of that side's missing pawns -- a pawn that walked to the
 * last rank wasn't captured, so it isn't shown as a trophy.
 */
function lostPieces(counts) {
  const promoted = ['n', 'b', 'r', 'q'].reduce((sum, role) => sum + Math.max(0, counts[role] - STARTING_COUNTS[role]), 0)
  const lost = []
  for (const role of VALUE_ORDER) {
    const missing =
      role === 'p'
        ? STARTING_COUNTS.p - counts.p - promoted
        : STARTING_COUNTS[role] - counts[role]
    if (missing > 0) lost.push({ role, count: missing })
  }
  return lost
}

const formatSigned = (value) => (value > 0 ? `+${value}` : value < 0 ? `${value}` : '')

/**
 * capturedByWhite: black pieces missing from the board (i.e. White took them),
 * shown as trophies next to White. capturedByBlack is the mirror image.
 * whiteLabel/blackLabel are each side's signed material lead, measured from the
 * pieces actually on the board (pawn 1, knight/bishop 3, rook 5, queen 9), so a
 * promotion counts for exactly what it's worth.
 */
export function materialSummary(placement) {
  const counts = countsFromPlacement(placement)
  const net = materialValue(counts.w) - materialValue(counts.b)
  return {
    capturedByWhite: lostPieces(counts.b),
    capturedByBlack: lostPieces(counts.w),
    whiteLabel: formatSigned(net),
    blackLabel: formatSigned(-net),
  }
}
