// A small built-in opponent for Crazy Chess. Stockfish only plays 8x8 chess
// with exactly one king per side, so it can't play these positions; this is a
// plain alpha-beta search with iterative deepening, a capture-only quiescence
// search and a simple material-plus-position evaluation. It is not strong, but
// it doesn't hang pieces and it finds short mates.

import { PIECE_VALUE, applyMove, countPieces, inCheck, legalMoves } from './crazyRules.js'

const MATE = 1_000_000

class Timeout extends Error {}

function evaluate(state) {
  const { board, n, turn } = state
  const mid = (n - 1) / 2
  let score = 0
  for (let sq = 0; sq < board.length; sq++) {
    const p = board[sq]
    if (!p) continue
    const f = sq % n
    const r = Math.floor(sq / n)
    let v = PIECE_VALUE[p.t]
    if (p.t === 'p') {
      // Reward pawns for walking toward promotion.
      const progress = p.c === 'w' ? r : n - 1 - r
      v += Math.round((progress / (n - 1)) ** 2 * 120)
    } else if (p.t !== 'k') {
      // Pieces a little better in the middle of the board.
      const dist = Math.abs(f - mid) + Math.abs(r - mid)
      v += Math.round(12 - (dist * 12) / n)
    }
    score += p.c === turn ? v : -v
  }
  return score
}

function orderMoves(state, moves) {
  const { board } = state
  const score = (m) => {
    let s = 0
    const victim = m.enPassant !== undefined ? board[m.enPassant] : board[m.to]
    if (victim) s += 10 * PIECE_VALUE[victim.t] - PIECE_VALUE[board[m.from].t] / 10 + 1000
    if (m.promo) s += PIECE_VALUE[m.promo]
    return s
  }
  return moves.map((m) => [score(m), m]).sort((a, b) => b[0] - a[0]).map((x) => x[1])
}

const isCapture = (state, m) => m.enPassant !== undefined || !!state.board[m.to] || m.promo === 'q'

/**
 * Searches the position for up to `timeMs` (and at most `maxDepth` moves
 * ahead). Returns { move, score, mate }: `score` is in centipawns from the side
 * to move's point of view, and `mate` is set (moves until mate, negative when
 * the side to move is the one getting mated) when the search found a forced
 * mate or a forced loss of every piece.
 */
export function search(state, { timeMs = 900, maxDepth = 8 } = {}) {
  const deadline = Date.now() + timeMs
  let nodes = 0
  const tick = () => {
    if ((++nodes & 255) === 0 && Date.now() > deadline) throw new Timeout()
  }

  function quiesce(s, alpha, beta, depth) {
    tick()
    if (countPieces(s.board, s.turn) === 0) return -MATE
    const stand = evaluate(s)
    if (depth === 0) return stand
    if (stand >= beta) return beta
    if (stand > alpha) alpha = stand
    const captures = orderMoves(s, legalMoves(s).filter((m) => isCapture(s, m)))
    for (const m of captures) {
      const v = -quiesce(applyMove(s, m), -beta, -alpha, depth - 1)
      if (v >= beta) return beta
      if (v > alpha) alpha = v
    }
    return alpha
  }

  function negamax(s, depth, alpha, beta, ply) {
    tick()
    if (countPieces(s.board, s.turn) === 0) return -MATE + ply
    const moves = legalMoves(s)
    if (moves.length === 0) return inCheck(s) ? -MATE + ply : 0
    if (depth === 0) return quiesce(s, alpha, beta, 4)
    let best = -Infinity
    for (const m of orderMoves(s, moves)) {
      const v = -negamax(applyMove(s, m), depth - 1, -beta, -alpha, ply + 1)
      if (v > best) best = v
      if (v > alpha) alpha = v
      if (alpha >= beta) break
    }
    return best
  }

  let rootMoves = orderMoves(state, legalMoves(state))
  if (rootMoves.length === 0) return { move: null, score: 0, mate: null }
  let bestMove = rootMoves[0]
  let bestScore = null
  for (let depth = 1; depth <= maxDepth; depth++) {
    try {
      let alpha = -Infinity
      let depthBest = null
      const scored = []
      for (const m of rootMoves) {
        const v = -negamax(applyMove(state, m), depth - 1, -Infinity, -alpha, 1)
        scored.push([v, m])
        if (v > alpha) {
          alpha = v
          depthBest = m
        }
      }
      bestMove = depthBest ?? bestMove
      bestScore = alpha
      // Search the best moves of this round first next time.
      rootMoves = scored.sort((a, b) => b[0] - a[0]).map((x) => x[1])
      if (Math.abs(alpha) >= MATE - 100) break
    } catch (e) {
      if (e instanceof Timeout) break
      throw e
    }
  }
  if (bestScore === null) bestScore = -evaluate(applyMove(state, bestMove))
  let mate = null
  if (bestScore >= MATE - 100) mate = Math.ceil((MATE - bestScore) / 2)
  else if (bestScore <= -MATE + 100) mate = -Math.ceil((MATE + bestScore) / 2)
  return { move: bestMove, score: bestScore, mate }
}

/**
 * Difficulty levels, using the same names as Classic chess. Lower levels look
 * fewer moves ahead and sometimes play a random legal move on purpose.
 */
export const CRAZY_LEVELS = {
  beginner: { maxDepth: 1, randomMoveChance: 0.4 },
  easy: { maxDepth: 2, randomMoveChance: 0.18 },
  medium: { maxDepth: 3, randomMoveChance: 0 },
  hard: { maxDepth: 4, randomMoveChance: 0 },
  expert: { maxDepth: 6, randomMoveChance: 0 },
  maximum: { maxDepth: 30, randomMoveChance: 0 },
}

/** Returns { move, score, mate } like search(); score is null for a deliberately random move. */
export function chooseMove(state, { timeMs = 900, level = 'medium' } = {}) {
  const { maxDepth, randomMoveChance } = CRAZY_LEVELS[level] ?? CRAZY_LEVELS.medium
  if (randomMoveChance > 0 && Math.random() < randomMoveChance) {
    const moves = legalMoves(state)
    if (moves.length) return { move: moves[Math.floor(Math.random() * moves.length)], score: null, mate: null }
  }
  return search(state, { timeMs, maxDepth })
}
