/** What separates the page from the ask: the page is plain JSON on its own line. */
const CONTEXT_SEP = '\n\n'

/** The page's own name: its article's label, then the note's heading. */
const outside_dialog = (page, selector) =>
  [...(page?.querySelectorAll(selector) ?? [])].find(
    element => !element.closest('dialog')
  )

const page_label = page => {
  const article = outside_dialog(page, 'article')
  const label = article?.getAttribute('aria-label')?.trim()
  if (label && label !== 'Note') return label
  const heading = article
    ?.querySelector('[itemprop="articleBody"] h1')
    ?.textContent?.trim()
  return (
    heading || label || outside_dialog(page, 'h1')?.textContent?.trim() || ''
  )
}

/** Whether any part of the element is inside the window. */
const in_window = element => {
  const box = element.getBoundingClientRect()
  return (
    box.width > 0 &&
    box.bottom > 0 &&
    box.top < innerHeight &&
    box.right > 0 &&
    box.left < innerWidth
  )
}

/** The typed items on screen, as elements; the page tool queries them on demand. */
const page_items = (page, on_screen) =>
  [...page.querySelectorAll('[itemscope][itemtype][itemid]:not([itemprop])')]
    .filter(element => !element.closest('form, [contenteditable]'))
    .filter(on_screen)

/** The page's map: what kinds of item it holds and how many; the page tool reads them. */
const page_types = items =>
  items.reduce((counts, element) => {
    const type = element.getAttribute('itemtype') ?? ''
    counts[type] = (counts[type] ?? 0) + 1
    return counts
  }, {})

/** The page as a map: what it holds on screen, or its text when it holds no items. Drafts and form values never enter context. */
export const page_context = (route, { on_screen = in_window } = {}) => {
  const page = document.querySelector('section[aria-label="Current page"]')
  const copy = /** @type {Element | undefined} */ (page?.cloneNode(true))
  copy
    ?.querySelectorAll(
      'header, footer, nav, menu, aside, button, svg, form, input, textarea, select, [contenteditable], [hidden], [aria-hidden="true"], dialog:not([open]), script, style, .mermaid'
    )
    .forEach(element => element.remove())
  copy?.querySelectorAll('*').forEach(element => element.append(' '))
  const text = copy?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  const items = page ? page_items(page, on_screen) : []
  const types = page_types(items)
  return {
    origin: location.origin,
    path: `${route.path}${route.hash || ''}`,
    title: page_label(page) || (route.path === '/' ? 'Thoughts' : route.path),
    ...(items.length ? { types } : { text })
  }
}

/** Context travels in the saved user turn, so replay keeps its original page. */
export const contextual_message = (text, context) =>
  context ? `${JSON.stringify(context)}${CONTEXT_SEP}${text}` : text

/**
 * d5: a message from before now, as a one-line pointer to its page: the saved
 * page is kept for replay and no longer sent again.
 * @param {string} content
 */
export const page_pointer = content => {
  if (typeof content !== 'string') return content
  const { text: said, context } = read_contextual_message(content)
  if (!context) return content
  return contextual_message(said, {
    path: context.path,
    title: context.title
  })
}

/**
 * d5: messages for one request: the latest user message keeps its page, and
 * each older one carries a pointer to its page instead of the page.
 * @param {Array<{ role: string, content: string }>} messages
 */
export const page_once = messages => {
  const latest = messages.findLastIndex(message => message.role === 'user')
  return messages.map((message, index) =>
    index === latest || message.role !== 'user'
      ? message
      : { ...message, content: page_pointer(message.content) }
  )
}

/** Old messages remain plain text; malformed envelopes remain visible. */
export const read_contextual_message = text => {
  if (!text.startsWith('{')) return { text }
  const end = text.indexOf(CONTEXT_SEP)
  if (end < 0) return { text }
  try {
    const context = JSON.parse(text.slice(0, end))
    if (typeof context.path !== 'string' || typeof context.title !== 'string')
      return { text }
    return { text: text.slice(end + CONTEXT_SEP.length), context }
  } catch {
    return { text }
  }
}
