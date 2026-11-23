import { useEffect, useRef } from 'react'
import { getPieceIconUrl } from '../lib/pieceIcons.js'

const PALETTE = [
  { role: 'king', color: 'white' }, { role: 'queen', color: 'white' }, { role: 'rook', color: 'white' },
  { role: 'bishop', color: 'white' }, { role: 'knight', color: 'white' }, { role: 'pawn', color: 'white' },
  { role: 'king', color: 'black' }, { role: 'queen', color: 'black' }, { role: 'rook', color: 'black' },
  { role: 'bishop', color: 'black' }, { role: 'knight', color: 'black' }, { role: 'pawn', color: 'black' },
]

const toolKey = (tool) => (tool && tool !== 'eraser' ? `${tool.color}-${tool.role}` : null)
// A little more forgiving than a mouse pointer needs, since a resting finger
// naturally drifts a few pixels -- keeps an intended tap from misfiring as a drag.
const DRAG_THRESHOLD_PX = 9

/**
 * A grid of piece swatches plus an eraser tool, supporting two ways to place a
 * piece: drag it onto the board (Chessground's dragNewPiece, anchored to the
 * mousemove/touchmove event that first crosses the drag threshold), or tap it
 * once to "arm" it, then tap a board square to drop it there without dragging.
 * Swatches are also plain buttons, so Enter/Space arms them from the keyboard.
 *
 * Swatches show the same artwork as the active piece set (see lib/pieceIcons.js)
 * rather than Unicode glyphs, so color is never ambiguous and the palette always
 * matches whichever theme is selected.
 *
 * Each press starts its own short-lived gesture with its own move/up handlers
 * (rather than shared component-level callbacks), so there's no risk of a stale
 * closure from a previous render mismatching the listener that gets removed.
 *
 * Touch listeners are attached natively with { passive: false }: React registers
 * touchstart as passive, where preventDefault() is ignored — the browser then
 * also fired its emulated mousedown/mouseup after every tap, so a tap on a phone
 * armed a piece and immediately disarmed it again.
 */
export default function PiecePalette({ pieceSet, activeTool, onSelectTool, onEraserToggle, onDragStart }) {
  const gridRef = useRef(null)
  const latestRef = useRef({ activeTool, onSelectTool, onDragStart })
  useEffect(() => {
    latestRef.current = { activeTool, onSelectTool, onDragStart }
  })

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return undefined

    const point = (e) => (e.touches && e.touches.length ? e.touches[0] : e.changedTouches?.[0] ?? e)

    const toggle = (piece) => {
      const { activeTool: current, onSelectTool: select } = latestRef.current
      select(toolKey(current) === toolKey(piece) ? null : piece)
    }

    const startGesture = (event) => {
      const button = event.target.closest?.('[data-piece]')
      if (!button || !grid.contains(button)) return
      if (event.type === 'mousedown' && event.button !== 0) return
      const piece = PALETTE[Number(button.dataset.piece)]
      // Blocks page scrolling, text selection and (for touch) the emulated mouse
      // events that would otherwise toggle the swatch a second time.
      event.preventDefault()
      const isTouch = event.type === 'touchstart'
      const start = point(event)
      const startX = start.clientX
      const startY = start.clientY
      let dragging = false

      const moveType = isTouch ? 'touchmove' : 'mousemove'
      const endType = isTouch ? 'touchend' : 'mouseup'

      function cleanup() {
        window.removeEventListener(moveType, onMove)
        window.removeEventListener(endType, onUp)
        window.removeEventListener('touchcancel', cleanup)
      }

      function onMove(e) {
        if (dragging) return
        const p = point(e)
        if (Math.hypot(p.clientX - startX, p.clientY - startY) > DRAG_THRESHOLD_PX) {
          dragging = true
          cleanup()
          latestRef.current.onDragStart(piece, e)
        } else if (e.cancelable) {
          // Not committed to a drag yet, but block the page from scrolling out
          // from under a finger that's about to start one.
          e.preventDefault()
        }
      }

      function onUp() {
        cleanup()
        if (!dragging) toggle(piece)
      }

      window.addEventListener(moveType, onMove, { passive: false })
      window.addEventListener(endType, onUp)
      if (isTouch) window.addEventListener('touchcancel', cleanup)
    }

    grid.addEventListener('mousedown', startGesture)
    grid.addEventListener('touchstart', startGesture, { passive: false })
    return () => {
      grid.removeEventListener('mousedown', startGesture)
      grid.removeEventListener('touchstart', startGesture)
    }
  }, [])

  // Keyboard activation (Enter/Space) produces a click with detail === 0; real
  // pointer presses are already handled by the gesture above.
  const handleKeyboardClick = (piece) => (event) => {
    if (event.detail !== 0) return
    onSelectTool(toolKey(activeTool) === toolKey(piece) ? null : piece)
  }

  const activeKey = toolKey(activeTool)

  return (
    <div className="piece-palette">
      <div className="piece-palette__grid" ref={gridRef}>
        {PALETTE.map((piece, index) => {
          const thisKey = `${piece.color}-${piece.role}`
          return (
            <button
              key={thisKey}
              type="button"
              data-piece={index}
              className={`piece-swatch${activeKey === thisKey ? ' is-active' : ''}`}
              onClick={handleKeyboardClick(piece)}
              aria-pressed={activeKey === thisKey}
              aria-label={`${piece.color} ${piece.role}: drag onto the board, or tap then tap a square`}
              title={`${piece.color} ${piece.role} — drag, or tap then tap a square`}
            >
              <img src={getPieceIconUrl(pieceSet, piece.color, piece.role)} alt="" draggable={false} />
            </button>
          )
        })}
      </div>
      <button
        type="button"
        className={`piece-swatch piece-swatch--eraser${activeTool === 'eraser' ? ' is-active' : ''}`}
        onClick={onEraserToggle}
        aria-pressed={activeTool === 'eraser'}
        aria-label="Eraser: tap a square on the board to remove its piece"
        title="Eraser — tap a piece on the board to remove it"
      >
        <span aria-hidden="true">⌫</span>
      </button>
    </div>
  )
}
