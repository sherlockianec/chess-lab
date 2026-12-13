/** The Crazy chess board square under a screen point, or null when the point is off the board. */
export function squareAtPoint(x, y) {
  const el = document.elementFromPoint(x, y)?.closest?.('[data-sq]')
  return el ? Number(el.dataset.sq) : null
}
