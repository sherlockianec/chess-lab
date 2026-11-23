// Small FEN helpers used by the position editor.
//
// The editor's single source of truth for an in-progress position is one full FEN
// string. These helpers let the UI read or change a single field (side to move,
// castling rights, en passant square) without disturbing the others. Board *piece
// placement* itself is owned by Chessground, not here — see PositionEditor.jsx.

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export const EMPTY_FEN = '8/8/8/8/8/8/8/8 w - - 0 1'
export const EMPTY_PLACEMENT = '8/8/8/8/8/8/8/8'

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const CASTLING_ORDER = ['K', 'Q', 'k', 'q']

/** Split a FEN into its six named fields, filling in sane defaults for missing ones. */
export function parseFen(fen) {
  const parts = String(fen || '').trim().split(/\s+/)
  return {
    placement: parts[0] || EMPTY_PLACEMENT,
    turn: parts[1] === 'b' ? 'b' : 'w',
    castling: parts[2] || '-',
    ep: parts[3] || '-',
    halfmove: parts[4] || '0',
    fullmove: parts[5] || '1',
  }
}

/** Re-join the six FEN fields into one string. */
export function buildFen({ placement, turn, castling, ep, halfmove, fullmove }) {
  return [
    placement || EMPTY_PLACEMENT,
    turn === 'b' ? 'b' : 'w',
    castling || '-',
    ep || '-',
    halfmove ?? '0',
    fullmove ?? '1',
  ].join(' ')
}

/**
 * En passant is only legal on the rank behind a pawn that just double-stepped: rank
 * 6 if it's White to move (Black just played ...p5), rank 3 if Black is to move.
 * The editor offers these as candidate squares without trying to reconstruct real
 * move history — the position validator has the final say on legality.
 */
export function possibleEpSquares(turn) {
  const rank = turn === 'b' ? '3' : '6'
  return FILES.map((f) => `${f}${rank}`)
}

/** Add or remove one castling letter (K/Q/k/q), preserving the conventional order. */
export function withCastlingRight(castling, letter, enabled) {
  const set = new Set((castling === '-' ? '' : castling).split('').filter(Boolean))
  if (enabled) set.add(letter)
  else set.delete(letter)
  const next = CASTLING_ORDER.filter((l) => set.has(l)).join('')
  return next || '-'
}

export function hasCastlingRight(castling, letter) {
  return castling !== '-' && castling.includes(letter)
}

/** Map a placement-only FEN field to { a1: 'K', e8: 'k', ... } (letter case = color). */
function pieceMapFromPlacement(placement) {
  const board = {}
  const ranks = placement.split('/')
  for (let r = 0; r < ranks.length && r < 8; r++) {
    const rank = 8 - r
    let file = 0
    for (const ch of ranks[r]) {
      if (/\d/.test(ch)) {
        file += Number(ch)
      } else {
        const fileLetter = FILES[file]
        if (fileLetter) board[`${fileLetter}${rank}`] = ch
        file += 1
      }
    }
  }
  return board
}

/**
 * Recompute which castling rights are actually possible from where the kings and
 * rooks currently sit: a right requires its king AND its rook to both still be on
 * their home squares. Used to keep the editor's castling checkboxes truthful as
 * the position is edited, rather than leaving stale rights checked after a king
 * or rook is moved or removed.
 */
export function deriveCastlingRights(placement) {
  const board = pieceMapFromPlacement(placement)
  const whiteKingHome = board.e1 === 'K'
  const blackKingHome = board.e8 === 'k'
  let rights = ''
  if (whiteKingHome && board.h1 === 'R') rights += 'K'
  if (whiteKingHome && board.a1 === 'R') rights += 'Q'
  if (blackKingHome && board.h8 === 'r') rights += 'k'
  if (blackKingHome && board.a8 === 'r') rights += 'q'
  return rights || '-'
}

/**
 * Castling rights after an edit changed the piece placement, respecting what the
 * user chose with the checkboxes: a right that is no longer possible is dropped,
 * one that just *became* possible (king and rook both back home) is switched on,
 * and one that was possible before and still is keeps whatever the user set.
 * Without this, moving any unrelated piece would quietly re-tick a right the
 * user had deliberately turned off.
 */
export function mergeCastlingRights(castling, previousPlacement, nextPlacement) {
  const before = deriveCastlingRights(previousPlacement)
  const after = deriveCastlingRights(nextPlacement)
  const next = CASTLING_ORDER.filter(
    (letter) => hasCastlingRight(after, letter) && (hasCastlingRight(castling, letter) || !hasCastlingRight(before, letter)),
  ).join('')
  return next || '-'
}

/**
 * Drop any castling right that the position can't actually have. chess.js loads
 * such rights without complaint, but Stockfish trusts them completely: a "K" right
 * with no rook on the first rank sends it into an endless loop looking for one,
 * which freezes the engine for the rest of the session.
 */
export function sanitizeCastling(fen) {
  const parsed = parseFen(fen)
  const possible = deriveCastlingRights(parsed.placement)
  const castling = CASTLING_ORDER.filter(
    (letter) => hasCastlingRight(parsed.castling, letter) && hasCastlingRight(possible, letter),
  ).join('')
  return buildFen({ ...parsed, castling: castling || '-' })
}

/**
 * Light structural check for FEN text typed or pasted into the editor. Deliberately
 * looser than a full legality check (an empty board or a missing king is fine
 * while editing — that's caught when a game is started), but it rejects text that
 * isn't a board at all, and fills in any omitted trailing fields.
 * Returns { ok: true, fen } with a normalized six-field FEN, or { ok: false, error }.
 */
export function normalizeFenInput(text) {
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return { ok: false, error: 'Paste or type a FEN first.' }

  const ranks = parts[0].split('/')
  if (ranks.length !== 8) return { ok: false, error: 'A FEN board needs exactly 8 ranks separated by "/".' }
  for (const rank of ranks) {
    if (!/^[1-8pnbrqkPNBRQK]+$/.test(rank)) {
      return { ok: false, error: `"${rank}" isn't a valid rank — use piece letters (KQRBNP / kqrbnp) and digits 1–8.` }
    }
    const width = [...rank].reduce((sum, ch) => sum + (/\d/.test(ch) ? Number(ch) : 1), 0)
    if (width !== 8) return { ok: false, error: `The rank "${rank}" covers ${width} squares instead of 8.` }
  }

  const [, turn = 'w', castling = '-', ep = '-', halfmove = '0', fullmove = '1'] = parts
  if (!/^[wb]$/.test(turn)) return { ok: false, error: 'Side to move must be "w" or "b".' }
  if (!/^(-|[KQkq]{1,4})$/.test(castling)) return { ok: false, error: 'Castling rights must be "-" or letters from KQkq.' }
  if (!/^(-|[a-h][36])$/.test(ep)) return { ok: false, error: 'The en passant square must be "-" or a square on rank 3 or 6.' }
  if (!/^\d+$/.test(halfmove) || !/^\d+$/.test(fullmove) || Number(fullmove) < 1) {
    return { ok: false, error: 'The move counters at the end of a FEN must be whole numbers.' }
  }
  // An en passant square only makes sense on the far side for the side to move;
  // a mismatched one is dropped rather than rejected (it's almost always a typo).
  const epForTurn = ep !== '-' && ep[1] === (turn === 'w' ? '6' : '3') ? ep : '-'

  // Re-serialize the ranks so "44" or "1111" style empty runs come out canonical
  // ("8"); chess.js rejects consecutive digits when a game is started.
  const placement = ranks
    .map((rank) => [...rank].map((ch) => (/\d/.test(ch) ? '1'.repeat(Number(ch)) : ch)).join(''))
    .map((rank) => rank.replace(/1+/g, (run) => String(run.length)))
    .join('/')

  return {
    ok: true,
    fen: sanitizeCastling(
      buildFen({ placement, turn, castling, ep: epForTurn, halfmove: String(Number(halfmove)), fullmove: String(Number(fullmove)) }),
    ),
  }
}

/**
 * The part of a FEN that decides whether two positions are "the same" for the
 * threefold-repetition rule: placement, side to move, castling rights and en
 * passant square — but not the two move counters.
 */
export const positionKey = (fen) => String(fen).split(' ').slice(0, 4).join(' ')

/** Side to move ('w' | 'b') of a FEN. */
export const fenTurn = (fen) => (String(fen).split(' ')[1] === 'b' ? 'b' : 'w')

/** Full-move number of a FEN (the last field), defaulting to 1. */
export function fenMoveNumber(fen) {
  const n = Number.parseInt(String(fen).split(' ')[5], 10)
  return Number.isFinite(n) && n > 0 ? n : 1
}
