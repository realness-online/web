const focused_class = 'focused'
const open_attr = 'data-plate-focus'
const preview_id = 'plate-preview'
const preview_css = 'svg .step.dim, svg .step.off { opacity: 0.35 }'

/**
 * Show every step of a slide deck at once, so a small plate reads as a whole
 * diagram rather than one empty stage.
 * @param {Element} plate
 * @param {boolean} on
 */
const preview = (plate, on) => {
  for (const frame of plate.querySelectorAll('iframe')) {
    const doc = frame.contentDocument
    const existing = doc?.getElementById(preview_id)
    if (!on) {
      existing?.remove()
      continue
    }
    if (!doc?.head || existing) continue
    const style = doc.createElement('style')
    style.id = preview_id
    style.textContent = preview_css
    doc.head.append(style)
  }
}

/** @param {Element} plate */
const close = plate => {
  preview(plate, true)
  plate.classList.remove(focused_class)
  plate.setAttribute('aria-expanded', 'false')
  plate.querySelector('.plate-close')?.remove()
  document.documentElement.removeAttribute(open_attr)
  if (plate instanceof HTMLElement) plate.focus({ preventScroll: true })
}

/** @param {Element} plate */
const open = plate => {
  preview(plate, false)
  plate.classList.add(focused_class)
  plate.setAttribute('aria-expanded', 'true')
  document.documentElement.setAttribute(open_attr, '')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'plate-close'
  button.textContent = 'Close'
  button.addEventListener('click', () => close(plate))
  plate.append(button)
  button.focus()
}

/**
 * @param {ParentNode} root
 */
const enhance = root => {
  for (const plate of root.querySelectorAll('.plates > .plate')) {
    if (!(plate instanceof HTMLElement)) continue
    plate.tabIndex = 0
    plate.setAttribute('role', 'button')
    plate.setAttribute('aria-expanded', 'false')
    const media = plate.querySelector('iframe, img')
    const title = media?.getAttribute('title') || media?.getAttribute('alt')
    if (!title) continue
    plate.setAttribute('aria-label', `Enlarge ${title}`)
    if (!plate.querySelector('figcaption')) {
      const caption = document.createElement('figcaption')
      caption.textContent = title
      plate.append(caption)
    }
    for (const frame of plate.querySelectorAll('iframe')) {
      frame.addEventListener('load', () => preview(plate, true))
      preview(plate, true)
    }
  }
}

const on_click = event => {
  const { target } = event
  if (!(target instanceof Element)) return
  if (target.closest('.plate-close')) return
  const focused = document.querySelector(`.plate.${focused_class}`)
  if (focused) {
    close(focused)
    return
  }
  const plate = target.closest('.plates > .plate')
  if (plate) open(plate)
}

const on_key = event => {
  const focused = document.querySelector(`.plate.${focused_class}`)
  if (focused) {
    if (event.key === 'Escape') close(focused)
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  const { target } = event
  if (!(target instanceof Element)) return
  const plate = target.closest('.plates > .plate')
  if (!plate) return
  event.preventDefault()
  open(plate)
}

/**
 * Make every plate under `root` click to focus.
 * @param {Document | HTMLElement} root
 * @returns {() => void} removes the listeners
 */
export const attach_plates = root => {
  const controller = new AbortController()
  const { signal } = controller
  enhance(root)
  root.addEventListener('click', on_click, { signal })
  root.addEventListener('keydown', on_key, { signal })
  return () => controller.abort()
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', () => attach_plates(document))
else attach_plates(document)
