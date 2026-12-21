/**
 * Whether a vertical swipe may move something inside chat. A swipe that moves
 * nothing in chat would scroll the page behind it on iPhone Safari.
 * @param {Element} target
 * @param {number} delta_y finger travel since the last move; positive is down
 * @returns {boolean}
 */
export const may_swipe = (target, delta_y) => {
  const area = target.closest('ol[data-chat], textarea, menu')
  if (!area) return false
  const { scrollTop, scrollHeight, clientHeight } = area
  if (scrollHeight <= clientHeight) return false
  if (delta_y > 0) return scrollTop > 0
  return scrollTop + clientHeight < scrollHeight - 1
}

/**
 * Keep every swipe inside one element; a swipe that cannot scroll chat stops.
 * @param {HTMLElement} element
 * @returns {() => void} removes the listeners
 */
export const hold_swipes = element => {
  let last_y = 0
  const start = (/** @type {TouchEvent} */ event) => {
    last_y = event.touches[0].clientY
  }
  const move = (/** @type {TouchEvent} */ event) => {
    const y = event.touches[0].clientY
    const delta_y = y - last_y
    last_y = y
    if (event.touches.length > 1) return
    if (!may_swipe(/** @type {Element} */ (event.target), delta_y))
      event.preventDefault()
  }
  element.addEventListener('touchstart', start, { passive: true })
  element.addEventListener('touchmove', move, { passive: false })
  return () => {
    element.removeEventListener('touchstart', start)
    element.removeEventListener('touchmove', move)
  }
}
