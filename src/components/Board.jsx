import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Chessground } from '@lichess-org/chessground'

/**
 * Thin React wrapper around Chessground (a vanilla-JS library, not a React
 * component). It owns the Chessground instance for its whole lifetime and keeps
 * it in sync with props via `.set()` — Chessground does its own diffing/animation
 * internally, so this just forwards whatever changed.
 *
 * Imperative methods (dragNewPiece, setPieces, forceSync, getFen, cancelPremove)
 * are exposed via a ref for the few things that genuinely need to reach into the
 * live instance: the piece palette starting a drag, and the editor/promotion flows
 * correcting the board after a change React's prop diff wouldn't otherwise catch.
 *
 * Premoves: while it's the opponent's turn the player can queue one move
 * (Chessground draws it in blue). As soon as the turn comes back — the new
 * position and its legal moves have been applied — the queued move is played if
 * it's still legal, and dropped if not.
 */
const Board = forwardRef(function Board(
  {
    fen,
    orientation = 'white',
    turnColor = 'white',
    check = false,
    lastMove,
    viewOnly = false,
    free = false,
    movableColor,
    dests,
    showDests = true,
    premovable = false,
    deleteOnDropOff = false,
    onMove,
    onSelect,
    onChange,
  },
  ref,
) {
  const hostRef = useRef(null)
  const cgRef = useRef(null)
  const appliedFenRef = useRef(fen)

  // Mount once. Callbacks are read from refs inside so this effect never needs to
  // re-run just because a parent re-created a handler function.
  const callbacksRef = useRef({})
  callbacksRef.current = { onMove, onSelect, onChange }

  useEffect(() => {
    if (!hostRef.current) return undefined
    const cg = Chessground(hostRef.current, {
      fen,
      orientation,
      turnColor,
      check,
      lastMove,
      viewOnly,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: {
        free,
        color: viewOnly ? undefined : movableColor,
        dests,
        showDests,
        events: {
          after: (orig, dest) => callbacksRef.current.onMove?.(orig, dest),
        },
      },
      premovable: { enabled: premovable },
      draggable: { enabled: !viewOnly, showGhost: true, deleteOnDropOff },
      events: {
        select: (key) => callbacksRef.current.onSelect?.(key),
        change: () => callbacksRef.current.onChange?.(cg.getFen()),
      },
    })
    cgRef.current = cg
    appliedFenRef.current = fen
    return () => cg.destroy()
    // Intentionally mount-only: every prop that can change afterwards is applied
    // through the sync effect below via cg.set(), matching how Chessground itself
    // is meant to be driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the live instance in sync with whatever React thinks the position/config
  // should be. The position itself is only re-applied when it actually changed:
  // re-applying it also wipes any arrows/circles the user has drawn, which used to
  // happen on every clock tick.
  useEffect(() => {
    const cg = cgRef.current
    if (!cg) return
    const config = {
      orientation,
      turnColor,
      check,
      lastMove,
      viewOnly,
      movable: {
        free,
        color: viewOnly ? undefined : movableColor,
        dests,
        showDests,
      },
      premovable: { enabled: premovable },
      draggable: { enabled: !viewOnly, deleteOnDropOff },
    }
    if (fen !== appliedFenRef.current) {
      config.fen = fen
      appliedFenRef.current = fen
    }
    cg.set(config)
    if (!premovable || viewOnly) cg.cancelPremove()
    else if (movableColor === turnColor && dests?.size) cg.playPremove()
  }, [fen, orientation, turnColor, check, lastMove, viewOnly, free, movableColor, dests, showDests, premovable, deleteOnDropOff])

  useImperativeHandle(ref, () => ({
    dragNewPiece(piece, event, force) {
      cgRef.current?.dragNewPiece(piece, event, force)
    },
    setPieces(piecesMap) {
      cgRef.current?.setPieces(piecesMap)
    },
    getFen() {
      return cgRef.current?.getFen()
    },
    /** Force a full re-sync even when the `fen` prop hasn't changed (e.g. a cancelled promotion). */
    forceSync(nextFen) {
      const target = nextFen ?? fen
      appliedFenRef.current = target
      cgRef.current?.set({ fen: target })
    },
    cancelPremove() {
      cgRef.current?.cancelPremove()
    },
  }))

  return <div className="board-host" ref={hostRef} />
})

export default Board
