// Crazy Chess rules: any mix of pieces, on any board from 8x8 to 16x16, with
// at most one king per side. Every piece moves exactly as in normal chess. The
// only differences are in setup and in how a game is won:
//
//   - A side that has a king loses by checkmate, as usual.
//   - A side with no king can't be checked or mated; it loses when it has no
//     pieces left on the board.
//
// chess.js only knows 8x8 boards, so this is a small self-contained move
// generator. Squares are indexes into a flat array: index = rank * n + file,
// where rank 0 is White's back rank and file 0 is the a-file.

export const MIN_SIZE = 8
export const MAX_SIZE = 16
export const FILES = 'abcdefghijklmnop'

export const ROLES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
export const ROLE_LETTER = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' }
export const PIECE_VALUE = { p: 100, n: 300, b: 320, r: 500, q: 900, k: 0 }

const KNIGHT_STEPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]
const KING_STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]]

export const opponent = (c) => (c === 'w' ? 'b' : 'w')
export const squareName = (n, sq) => `${FILES[sq % n]}${Math.floor(sq / n) + 1}`

/** A piece: { c: 'w' | 'b', t: 'p' | 'n' | 'b' | 'r' | 'q' | 'k', m: hasMoved }. */
export const makePiece = (c, t, m = false) => ({ c, t, m })

export function emptyBoard(n) {
  return new Array(n * n).fill(null)
}

/**
 * A familiar starting setup scaled to any size: a full row of pawns on each
 * side's second rank, and a back rank with the usual eight pieces in the middle
 * and extra knights, bishops and rooks filling the edges.
 */
export function standardBoard(n) {
  const board = emptyBoard(n)
  const core = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r']
  const extra = n - 8
  const left = Math.floor(extra / 2)
  const fill = ['b', 'n', 'r'] // read outward from the core
  const back = new Array(n)
  for (let i = 0; i < 8; i++) back[left + i] = core[i]
  for (let i = 0; i < left; i++) back[left - 1 - i] = fill[i % 3]
  for (let i = 0; i < extra - left; i++) back[left + 8 + i] = fill[i % 3]
  for (let f = 0; f < n; f++) {
    board[f] = makePiece('w', back[f])
    board[n + f] = makePiece('w', 'p')
    board[(n - 2) * n + f] = makePiece('b', 'p')
    board[(n - 1) * n + f] = makePiece('b', back[f])
  }
  return board
}

/** Keeps every piece that still fits when the board grows or shrinks. */
export function resizeBoard(board, oldN, newN) {
  const next = emptyBoard(newN)
  for (let sq = 0; sq < board.length; sq++) {
    const p = board[sq]
    if (!p) continue
    const f = sq % oldN
    let r = Math.floor(sq / oldN)
    // Black's pieces stay anchored to the top edge, White's to the bottom, so
    // a resized standard setup is still sensible.
    if (p.c === 'b') r = newN - (oldN - r)
    if (f < newN && r >= 0 && r < newN) next[r * newN + f] = p
  }
  return next
}

export function newGame(n, board, turn) {
  const state = { n, board: board.map((p) => (p ? { ...p } : null)), turn, ep: -1, halfmove: 0, fullmove: 1 }
  state.key = positionKey(state)
  return state
}

export function positionKey(state) {
  let s = ''
  for (const p of state.board) s += p ? (p.c === 'w' ? p.t.toUpperCase() : p.t) + (p.m ? '' : '*') : '.'
  return `${s}|${state.turn}|${state.ep}`
}

export function findKing(board, color) {
  for (let i = 0; i < board.length; i++) {
    const p = board[i]
    if (p && p.c === color && p.t === 'k') return i
  }
  return -1
}

export function countPieces(board, color) {
  let count = 0
  for (const p of board) if (p && p.c === color) count++
  return count
}

/** Is square `sq` attacked by any piece of color `by`? */
export function isAttacked(board, n, sq, by) {
  const f = sq % n
  const r = Math.floor(sq / n)
  const at = (ff, rr) => (ff >= 0 && ff < n && rr >= 0 && rr < n ? board[rr * n + ff] : undefined)

  // Pawns: a white pawn attacks diagonally upward, so it sits one rank below.
  const pr = by === 'w' ? r - 1 : r + 1
  for (const df of [-1, 1]) {
    const p = at(f + df, pr)
    if (p && p.c === by && p.t === 'p') return true
  }
  for (const [df, dr] of KNIGHT_STEPS) {
    const p = at(f + df, r + dr)
    if (p && p.c === by && p.t === 'n') return true
  }
  for (const [df, dr] of KING_STEPS) {
    const p = at(f + df, r + dr)
    if (p && p.c === by && p.t === 'k') return true
  }
  for (const [dirs, roles] of [[ROOK_DIRS, 'rq'], [BISHOP_DIRS, 'bq']]) {
    for (const [df, dr] of dirs) {
      let ff = f + df
      let rr = r + dr
      while (ff >= 0 && ff < n && rr >= 0 && rr < n) {
        const p = board[rr * n + ff]
        if (p) {
          if (p.c === by && roles.includes(p.t)) return true
          break
        }
        ff += df
        rr += dr
      }
    }
  }
  return false
}

export function inCheck(state, color = state.turn) {
  const k = findKing(state.board, color)
  return k >= 0 && isAttacked(state.board, state.n, k, opponent(color))
}

/** Moves that follow how pieces move, before checking whether they leave one's own king in check. */
function pseudoMoves(state) {
  const { board, n, turn, ep } = state
  const moves = []
  const promoRank = turn === 'w' ? n - 1 : 0
  const startRank = turn === 'w' ? 1 : n - 2
  const dir = turn === 'w' ? 1 : -1

  const addPawn = (from, to, extra = {}) => {
    if (Math.floor(to / n) === promoRank) {
      for (const promo of ['q', 'r', 'b', 'n']) moves.push({ from, to, promo, ...extra })
    } else {
      moves.push({ from, to, ...extra })
    }
  }

  for (let from = 0; from < board.length; from++) {
    const p = board[from]
    if (!p || p.c !== turn) continue
    const f = from % n
    const r = Math.floor(from / n)

    if (p.t === 'p') {
      const r1 = r + dir
      if (r1 >= 0 && r1 < n) {
        const one = r1 * n + f
        if (!board[one]) {
          addPawn(from, one)
          const r2 = r + 2 * dir
          if (r === startRank && r2 >= 0 && r2 < n && !board[r2 * n + f]) {
            moves.push({ from, to: r2 * n + f, double: true })
          }
        }
        for (const df of [-1, 1]) {
          const ff = f + df
          if (ff < 0 || ff >= n) continue
          const to = r1 * n + ff
          const target = board[to]
          if (target && target.c !== turn) addPawn(from, to)
          else if (!target && to === ep) moves.push({ from, to, enPassant: r * n + ff })
        }
      }
      continue
    }

    if (p.t === 'n' || p.t === 'k') {
      for (const [df, dr] of p.t === 'n' ? KNIGHT_STEPS : KING_STEPS) {
        const ff = f + df
        const rr = r + dr
        if (ff < 0 || ff >= n || rr < 0 || rr >= n) continue
        const to = rr * n + ff
        if (!board[to] || board[to].c !== turn) moves.push({ from, to })
      }
      if (p.t === 'k') addCastling(state, from, moves)
      continue
    }

    const dirs = p.t === 'r' ? ROOK_DIRS : p.t === 'b' ? BISHOP_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS]
    for (const [df, dr] of dirs) {
      let ff = f + df
      let rr = r + dr
      while (ff >= 0 && ff < n && rr >= 0 && rr < n) {
        const to = rr * n + ff
        const target = board[to]
        if (target) {
          if (target.c !== turn) moves.push({ from, to })
          break
        }
        moves.push({ from, to })
        ff += df
        rr += dr
      }
    }
  }
  return moves
}

/**
 * Castling, generalized: an unmoved king on its own back rank castles with the
 * nearest unmoved rook on either side of it, as long as every square between
 * them is empty, the king isn't in check, and it doesn't pass through or land on
 * an attacked square. The king moves two squares toward the rook and the rook
 * lands on the square the king crossed -- exactly like normal chess.
 */
function addCastling(state, from, moves) {
  const { board, n, turn } = state
  const king = board[from]
  const homeRank = turn === 'w' ? 0 : n - 1
  if (king.m || Math.floor(from / n) !== homeRank) return
  const enemy = opponent(turn)
  if (isAttacked(board, n, from, enemy)) return
  const f = from % n
  for (const side of [1, -1]) {
    let ff = f + side
    while (ff >= 0 && ff < n && !board[homeRank * n + ff]) ff += side
    if (ff < 0 || ff >= n) continue
    const rookSq = homeRank * n + ff
    const rook = board[rookSq]
    if (!rook || rook.c !== turn || rook.t !== 'r' || rook.m) continue
    if (Math.abs(ff - f) < 3) continue // the king needs room to land short of the rook
    const pass = from + side
    const to = from + 2 * side
    if (isAttacked(board, n, pass, enemy) || isAttacked(board, n, to, enemy)) continue
    moves.push({ from, to, castle: { rookFrom: rookSq, rookTo: pass } })
  }
}

/** Plays a move and returns the new state (the old one is left untouched). */
export function applyMove(state, move) {
  const { n } = state
  const board = state.board.slice()
  const piece = board[move.from]
  const captured = move.enPassant !== undefined ? board[move.enPassant] : board[move.to]
  board[move.from] = null
  if (move.enPassant !== undefined) board[move.enPassant] = null
  board[move.to] = { c: piece.c, t: move.promo ?? piece.t, m: true }
  if (move.castle) {
    const rook = board[move.castle.rookFrom]
    board[move.castle.rookFrom] = null
    board[move.castle.rookTo] = { ...rook, m: true }
  }
  const next = {
    n,
    board,
    turn: opponent(state.turn),
    ep: move.double ? (move.from + move.to) / 2 : -1,
    halfmove: piece.t === 'p' || captured ? 0 : state.halfmove + 1,
    fullmove: state.fullmove + (state.turn === 'b' ? 1 : 0),
  }
  next.key = positionKey(next)
  return next
}

/** All legal moves for the side to move. A side without a king has no check to worry about. */
export function legalMoves(state) {
  const pseudo = pseudoMoves(state)
  if (findKing(state.board, state.turn) < 0) return pseudo
  return pseudo.filter((m) => !inCheck(applyMove(state, m), state.turn))
}

/**
 * The state of play. `history` is the list of position keys so far (for
 * threefold repetition). Returns { over, reason, winner }, with reasons
 * 'checkmate' | 'no-pieces' | 'stalemate' | 'kings-only' | 'repetition' | 'fifty-move'.
 */
export function gameStatus(state, history = []) {
  const { board, turn } = state
  const other = opponent(turn)
  if (countPieces(board, turn) === 0) return { over: true, reason: 'no-pieces', winner: other }
  if (countPieces(board, other) === 0) return { over: true, reason: 'no-pieces', winner: turn }
  const moves = legalMoves(state)
  if (moves.length === 0) {
    if (inCheck(state)) return { over: true, reason: 'checkmate', winner: other }
    return { over: true, reason: 'stalemate', winner: null }
  }
  if (board.every((p) => !p || p.t === 'k')) return { over: true, reason: 'kings-only', winner: null }
  if (state.halfmove >= 100) return { over: true, reason: 'fifty-move', winner: null }
  if (history.filter((k) => k === state.key).length >= 3) return { over: true, reason: 'repetition', winner: null }
  return { over: false, reason: null, winner: null, moves }
}

export function describeCrazyResult(result) {
  const NAME = { w: 'White', b: 'Black' }
  const winner = NAME[result.winner]
  const loser = NAME[opponent(result.winner)]
  switch (result.reason) {
    case 'checkmate':
      return `Checkmate — ${winner} wins.`
    case 'no-pieces':
      return `${loser} has no pieces left — ${winner} wins.`
    case 'resignation':
      return `${loser} resigned — ${winner} wins.`
    case 'stalemate':
      return 'Stalemate — draw.'
    case 'kings-only':
      return 'Only kings are left — draw.'
    case 'fifty-move':
      return 'Draw — fifty-move rule.'
    case 'repetition':
      return 'Draw — threefold repetition.'
    default:
      return 'Game over.'
  }
}

/**
 * Checks an edited board before a game starts. Returns null when it's fine, or
 * a sentence saying what to fix.
 */
export function validateSetup(n, board, turn) {
  for (const c of ['w', 'b']) {
    const name = c === 'w' ? 'White' : 'Black'
    if (countPieces(board, c) === 0) return `${name} needs at least one piece.`
    if (board.filter((p) => p && p.c === c && p.t === 'k').length > 1) return `${name} can have only one king.`
  }
  for (let sq = 0; sq < board.length; sq++) {
    const p = board[sq]
    if (!p || p.t !== 'p') continue
    const r = Math.floor(sq / n)
    if ((p.c === 'w' && r === n - 1) || (p.c === 'b' && r === 0)) {
      return `The ${p.c === 'w' ? 'white' : 'black'} pawn on ${squareName(n, sq)} is already on its last rank — make it another piece.`
    }
  }
  const waiting = opponent(turn)
  const k = findKing(board, waiting)
  if (k >= 0 && isAttacked(board, n, k, turn)) {
    return `${waiting === 'w' ? 'White' : 'Black'}'s king is in check, but it's ${turn === 'w' ? 'White' : 'Black'} to move. Move the king out of check or switch the side to move.`
  }
  return null
}

/** Short move text for the move list, like "Nf3", "exd5", "O-O" or "e8=Q". */
export function moveText(state, move) {
  const { n, board } = state
  const p = board[move.from]
  if (move.castle) return move.to > move.from ? 'O-O' : 'O-O-O'
  const capture = !!board[move.to] || move.enPassant !== undefined
  const to = squareName(n, move.to)
  let text
  if (p.t === 'p') {
    text = capture ? `${FILES[move.from % n]}x${to}` : to
    if (move.promo) text += `=${move.promo.toUpperCase()}`
  } else {
    text = `${p.t.toUpperCase()}${capture ? 'x' : ''}${to}`
  }
  const next = applyMove(state, move)
  if (inCheck(next)) text += legalMoves(next).length === 0 ? '#' : '+'
  return text
}
