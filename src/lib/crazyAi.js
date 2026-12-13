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

export function chooseMove(state, { timeMs = 900, maxDepth = 6 } = {}) {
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

  function search(s, depth, alpha, beta, ply) {
    tick()
    if (countPieces(s.board, s.turn) === 0) return -MATE + ply
    const moves = legalMoves(s)
    if (moves.length === 0) return inCheck(s) ? -MATE + ply : 0
    if (depth === 0) return quiesce(s, alpha, beta, 4)
    let best = -Infinity
    for (const m of orderMoves(s, moves)) {
      const v = -search(applyMove(s, m), depth - 1, -beta, -alpha, ply + 1)
      if (v > best) best = v
      if (v > alpha) alpha = v
      if (alpha >= beta) break
    }
    return best
  }

  let rootMoves = orderMoves(state, legalMoves(state))
  if (rootMoves.length === 0) return null
  let bestMove = rootMoves[0]
  for (let depth = 1; depth <= maxDepth; depth++) {
    try {
      let alpha = -Infinity
      let depthBest = null
      const scored = []
      for (const m of rootMoves) {
        const v = -search(applyMove(state, m), depth - 1, -Infinity, -alpha, 1)
        scored.push([v, m])
        if (v > alpha) {
          alpha = v
          depthBest = m
        }
      }
      bestMove = depthBest ?? bestMove
      // Search the best moves of this round first next time.
      rootMoves = scored.sort((a, b) => b[0] - a[0]).map((x) => x[1])
      if (alpha >= MATE - 100) break
    } catch (e) {
      if (e instanceof Timeout) break
      throw e
    }
  }
  return bestMove
}

