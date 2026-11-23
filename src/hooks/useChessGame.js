import { useCallback, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { positionKey } from '../lib/fen.js'

const entryFor = (fen) => ({ fen, san: null, from: null, to: null })

/**
 * Owns the state of a game in progress: the position history (for undo/redo and
 * the move list), whose turn it is, and game-over detection.
 *
 * A fresh Chess instance is derived from the *current* FEN rather than mutated
 * move-by-move, so undo/redo can never leave chess.js's internal state out of
 * sync with what's on screen — "the position at step N" is always just "load this
 * FEN", nothing more stateful than that. The one rule that does need history,
 * threefold repetition, is counted directly from the stored positions instead.
 *
 * Undo removes one *group* of plies at a time (see undo() below) and pushes that
 * whole group onto a redo stack, so redo() always restores exactly what the most
 * recent undo took back — even when undo and redo are called with different ply
 * counts (used by App.jsx to take back a full human+engine exchange in one step).
 *
 * makeMove/undo/redo work on a ref holding the latest state and report their
 * outcome synchronously. Computing the result inside a setState updater (as this
 * hook once did) only works when React happens to run the updater eagerly, which
 * it skips whenever another update is already queued — e.g. right after the
 * engine's "thinking" flag clears — and the callers then wrongly saw a failed
 * move: the clock never switched sides and the redo stack was never cleared.
 */
export function useChessGame(initialFen) {
  const [state, setState] = useState(() => ({ past: [entryFor(initialFen)], redo: [] }))
  const stateRef = useRef(state)

  const commit = useCallback((next) => {
    stateRef.current = next
    setState(next)
  }, [])

  const { past, redo: redoStack } = state
  const current = past[past.length - 1]

  const chess = useMemo(() => {
    try {
      return new Chess(current.fen)
    } catch {
      return new Chess()
    }
  }, [current.fen])

  const status = useMemo(() => {
    if (chess.isCheckmate()) {
      return { over: true, reason: 'checkmate', winner: chess.turn() === 'w' ? 'b' : 'w' }
    }
    if (chess.isStalemate()) return { over: true, reason: 'stalemate', winner: null }
    if (chess.isInsufficientMaterial()) return { over: true, reason: 'insufficient-material', winner: null }
    const key = positionKey(current.fen)
    const occurrences = past.reduce((n, p) => n + (positionKey(p.fen) === key ? 1 : 0), 0)
    if (occurrences >= 3) return { over: true, reason: 'repetition', winner: null }
    if (chess.isDrawByFiftyMoves()) return { over: true, reason: 'fifty-move', winner: null }
    return { over: false, reason: null, winner: null }
  }, [chess, current.fen, past])

  const resetTo = useCallback((fen) => commit({ past: [entryFor(fen)], redo: [] }), [commit])

  /** Plays a move ({ from, to, promotion } or SAN). Returns the chess.js Move on success, null if illegal. */
  const makeMove = useCallback(
    (move) => {
      const { past: prev } = stateRef.current
      const next = new Chess(prev[prev.length - 1].fen)
      let played = null
      try {
        played = next.move(move)
      } catch {
        played = null
      }
      if (!played) return null
      commit({ past: [...prev, { fen: next.fen(), san: played.san, from: played.from, to: played.to }], redo: [] })
      return played
    },
    [commit],
  )

  /** Takes back up to `plies` moves as one redo group. Returns the new current FEN, or null if nothing changed. */
  const undo = useCallback(
    (plies = 1) => {
      const { past: prev, redo } = stateRef.current
      if (prev.length <= 1) return null
      const count = Math.min(plies, prev.length - 1)
      const group = prev.slice(prev.length - count) // oldest-first within the group
      const remaining = prev.slice(0, prev.length - count)
      commit({ past: remaining, redo: [group, ...redo] })
      return remaining[remaining.length - 1].fen
    },
    [commit],
  )

  /** Restores the most recently undone group. Returns the new current FEN, or null if there was nothing to redo. */
  const redo = useCallback(() => {
    const { past: prev, redo: stack } = stateRef.current
    if (!stack.length) return null
    const [group, ...rest] = stack
    const restored = [...prev, ...group]
    commit({ past: restored, redo: rest })
    return restored[restored.length - 1].fen
  }, [commit])

  const history = useMemo(() => past.slice(1).map((p) => p.san), [past])
  const lastMove = useMemo(
    () => (current.from && current.to ? { from: current.from, to: current.to } : null),
    [current.from, current.to],
  )

  return {
    fen: current.fen,
    startFen: past[0].fen,
    chess,
    turn: chess.turn(),
    status,
    history,
    /** Full per-ply detail (fen/san/from/to), index 0 = starting position — used by game review/PGN export. */
    moveRecords: past,
    lastMove,
    canUndo: past.length > 1,
    canRedo: redoStack.length > 0,
    plyCount: past.length - 1,
    makeMove,
    undo,
    redo,
    resetTo,
  }
}
