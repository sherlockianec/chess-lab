import { useRef, useState } from 'react'
import { getPieceIconUrl } from '../lib/pieceIcons.js'
import { FILES, ROLES } from '../lib/crazyRules.js'
import { squareAtPoint } from '../lib/squareAtPoint.js'

const COLOR_NAME = { w: 'white', b: 'black' }
// A resting finger drifts a few pixels; anything less than this is a tap.
const DRAG_THRESHOLD_PX = 6

/**
 * An N x N board (8x8 up to 16x16) for Crazy chess. Chessground, which draws
 * the Classic board, only supports 8x8, so this is a plain CSS grid.
 *
 * Pieces can be tapped (tap a piece, then a square) or dragged. `canDrag(sq)`
 * says which pieces may be picked up; `onTap(sq)` and `onDrop(from, to)` report
 * what happened, with `to` null when a piece is dropped off the board.
 */
export default function CrazyBoard({
  n,
  board,
  orientation,
  pieceSet,
  selected = -1,
  dests,
  showDests = true,
  lastMove,
  checkSq = -1,
  facingBlack = false,
  canDrag = () => false,
  onTap,
  onDrop,
}) {
  const gesture = useRef(null)
  const [ghost, setGhost] = useState(null) // { url, x, y, size, from }

  const ranks = [...Array(n).keys()]
  const files = [...Array(n).keys()]
  if (orientation === 'white') ranks.reverse()
  else files.reverse()
  const bottomRank = ranks[n - 1]
  const leftFile = files[0]

  const handlePointerDown = (sq) => (event) => {
    if (event.button !== undefined && event.button !== 0) return
    gesture.current = { sq, x: event.clientX, y: event.clientY, dragging: false, size: event.currentTarget.offsetWidth }
    if (canDrag(sq)) event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const handlePointerMove = (event) => {
    const g = gesture.current
    if (!g || !canDrag(g.sq)) return
    if (!g.dragging && Math.hypot(event.clientX - g.x, event.clientY - g.y) < DRAG_THRESHOLD_PX) return
    g.dragging = true
    const p = board[g.sq]
    setGhost({
      url: getPieceIconUrl(pieceSet, COLOR_NAME[p.c], ROLES[p.t]),
      x: event.clientX,
      y: event.clientY,
      size: g.size,
      from: g.sq,
    })
  }

  const handlePointerUp = (event) => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    if (g.dragging) {
      setGhost(null)
      const to = squareAtPoint(event.clientX, event.clientY)
      if (to !== g.sq) onDrop?.(g.sq, to)
      return
    }
    onTap?.(g.sq)
  }

  const handlePointerCancel = () => {
    gesture.current = null
    setGhost(null)
  }

  // Keyboard presses arrive as clicks with detail 0; pointer presses are handled above.
  const handleKeyboardClick = (sq) => (event) => {
    if (event.detail === 0) onTap?.(sq)
  }

  return (
    <>
      <div
        className={`crazy-board${facingBlack ? ' is-facing-black' : ''}`}
        style={{
          gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${n}, minmax(0, 1fr))`,
          '--crazy-n': n,
        }}
        role="grid"
        aria-label={`${n} by ${n} board`}
      >
        {ranks.map((r) =>
          files.map((f) => {
            const sq = r * n + f
            const p = board[sq]
            const classes = ['crazy-sq', (r + f) % 2 === 0 ? 'is-dark' : 'is-light']
            if (sq === selected) classes.push('is-selected')
            if (lastMove && (sq === lastMove.from || sq === lastMove.to)) classes.push('is-last')
            if (sq === checkSq) classes.push('is-check')
            if (showDests && dests?.has(sq)) classes.push(p ? 'is-capture' : 'is-dest')
            if (ghost && ghost.from === sq) classes.push('is-drag-origin')
            return (
              <button
                key={sq}
                type="button"
                data-sq={sq}
                className={classes.join(' ')}
                onPointerDown={handlePointerDown(sq)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onClick={handleKeyboardClick(sq)}
                aria-label={`${FILES[f]}${r + 1}${p ? `, ${COLOR_NAME[p.c]} ${ROLES[p.t]}` : ''}`}
              >
                {p && <img src={getPieceIconUrl(pieceSet, COLOR_NAME[p.c], ROLES[p.t])} alt="" draggable={false} />}
                {f === leftFile && <span className="crazy-coord crazy-coord--rank">{r + 1}</span>}
                {r === bottomRank && <span className="crazy-coord crazy-coord--file">{FILES[f]}</span>}
              </button>
            )
          }),
        )}
      </div>
      {ghost && (
        <img
          className="crazy-ghost"
          src={ghost.url}
          alt=""
          style={{ left: ghost.x, top: ghost.y, width: ghost.size, height: ghost.size }}
        />
      )}
    </>
  )
}
