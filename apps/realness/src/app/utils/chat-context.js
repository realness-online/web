/** What separates the open page from the ask. */
const CONTEXT_SEP = '\n\n'

/** The open page block: Schema.org microdata HTML, one item per message. */
const PAGE_OPEN = '<article itemscope itemtype="https://schema.org/WebPage"'
const PAGE_CLOSE = '</article>'
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escape = value =>
  String(value ?? '').replace(/[&<>"]/g, char => ENTITIES[char])

const pad = depth => '  '.repeat(depth)

const page_row = (name, value, depth) => {
  const at = pad(depth)
  const term = `${at}<dt>${name}</dt>\n${at}`
  if (Array.isArray(value))
    return `${term}<dd itemprop="${name}" data-list>${value.map(each => `<span>${escape(each)}</span>`).join('')}</dd>`
  if (value && typeof value === 'object')
    return `${term}<dd itemprop="${name}" itemscope>\n${page_dl(value, depth + 1)}\n${at}</dd>`
  if (value === null) return `${term}<dd itemprop="${name}" data-null></dd>`
  if (typeof value === 'number')
    return `${term}<dd itemprop="${name}" data-number>${value}</dd>`
  return `${term}<dd itemprop="${name}">${escape(value)}</dd>`
}

const page_dl = (value, depth) =>
  `${pad(depth)}<dl>\n${Object.entries(value)
    .map(([key, each]) => page_row(key, each, depth + 1))
    .join('\n')}\n${pad(depth)}</dl>`

/** The page as one schema.org WebPage item: title, path, and what it shows. */
const page_html = context =>
  `${PAGE_OPEN}>\n${page_dl(context, 1)}\n${PAGE_CLOSE}`

/** The page block read back from its markup, or null when it is not one. */
const read_page_html = html => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const article = doc.querySelector('article[itemscope]')
  const rows = dl => {
    const out = {}
    const nodes = [...dl.children]
    for (let index = 0; index < nodes.length; index++) {
      if (nodes[index].tagName !== 'DT') continue
      const name = nodes[index].textContent.trim()
      const dd = nodes[index + 1]
      if (dd?.tagName === 'DD') out[name] = read_dd(dd)
    }
    return out
  }
  const read_dd = dd => {
    if (dd.hasAttribute('data-null')) return null
    if (dd.hasAttribute('data-list'))
      return [...dd.children].map(element => element.textContent)
    if (dd.hasAttribute('itemscope'))
      return rows(dd.querySelector('dl') ?? doc.createElement('dl'))
    if (dd.hasAttribute('data-number')) return Number(dd.textContent)
    return dd.textContent
  }
  const dl = article?.querySelector('dl')
  return dl ? rows(dl) : null
}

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

/** The typed items on screen, as elements; the items tool queries them on demand. */
const page_items = (page, on_screen) =>
  [...page.querySelectorAll('[itemscope][itemtype][itemid]:not([itemprop])')]
    .filter(element => !element.closest('form, [contenteditable]'))
    .filter(on_screen)

/** The page's map: what kinds of item it holds and how many; the items tool reads them. */
const page_types = items =>
  items.reduce((counts, element) => {
    const type = element.getAttribute('itemtype') ?? ''
    counts[type] = (counts[type] ?? 0) + 1
    return counts
  }, {})

/** A person's address: `/+` and their number. */
export const PERSON = /^\/\+\d+$/

/** Who is signed in, or null when no one is. */
const signed_in = () => {
  const me = globalThis.localStorage?.me ?? ''
  return PERSON.test(me) ? me : null
}

/** An itemid written in text: a person, a kind, a time. */
const ITEMID = /\/\+\d+\/[a-z]+\/\d+/g

/** How many named items the room lists. */
const NAMED_LIMIT = 20

/** The vault note the page shows: its itemid from the address, its file from the page's own footer. */
const PLAN_FILE = /(^|\/)Projects\/.+\.md$/

/** A plan's file as an actor path; an index plan loads its folder. */
export const note_load = context => {
  const file = context?.note?.file
  if (
    typeof file !== 'string' ||
    !file.endsWith('.md') ||
    !/(^|\/)Projects\//.test(file)
  )
    return null
  const relative = file.replace(/^people\/\+\d+\/vault\//, '')
  const target =
    relative.startsWith('orgs/') || relative.startsWith('vault/')
      ? relative
      : `vault/${relative}`
  return target.endsWith('/index.md')
    ? target.slice(0, -'/index.md'.length)
    : target
}

const page_note = (route, page) => {
  const itemid = /^\/vault(\/\+.+)$/.exec(route.path)?.[1]
  if (!itemid) return null
  const file = page
    ?.querySelector('footer[aria-label="Note file"] code')
    ?.textContent?.trim()
  return {
    itemid,
    ...(file ? { file } : {}),
    ...(file && PLAN_FILE.test(file) ? { skill: 'projects' } : {})
  }
}

/** The items the page's words name, beyond the page itself and what it shows as items. */
const named_items = (text, shown, own) => [
  ...new Set(
    (text.match(ITEMID) ?? []).filter(
      itemid => itemid !== own && !shown.has(itemid)
    )
  )
]

const HEADING = /^H([1-6])$/
const BLOCKS = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'BLOCKQUOTE',
  'FIGURE',
  'FIGCAPTION',
  'DL',
  'MAIN',
  'DETAILS',
  'SUMMARY',
  'HR'
])

const inline = node =>
  [...node.childNodes].map(readable_parts).join('').replace(/\s+/g, ' ').trim()

const readable_parts = node => {
  if (node.nodeType === Node.TEXT_NODE)
    return node.textContent.replace(/\s+/g, ' ')
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const tag = node.tagName
  const inner = () => [...node.childNodes].map(readable_parts).join('')
  const level = HEADING.exec(tag)?.[1]
  if (level) return `\n\n${'#'.repeat(Number(level))} ${inline(node)}\n\n`
  if (tag === 'BR') return '\n'
  if (tag === 'PRE') return `\n\n\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`
  if (tag === 'LI') return `\n- ${inline(node)}`
  if (tag === 'UL' || tag === 'OL') return `\n${inner()}\n\n`
  if (tag === 'TR') return `\n| ${[...node.children].map(inline).join(' | ')} |`
  if (tag === 'TABLE') return `\n\n${inner()}\n\n`
  if (tag === 'DT') return `\n${inline(node)}: `
  if (tag === 'DD') return inline(node)
  if (tag === 'CODE') return `\`${node.textContent.trim()}\``
  if (BLOCKS.has(tag)) return `\n\n${inner()}\n\n`
  return `${inner()} `
}

/** The page's words with their shape: headings, lists, tables and paragraphs, as markdown. */
const readable_text = element =>
  element
    ? readable_parts(element)
        .split('\n')
        .map(line => line.replace(/ +/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : ''

/** The page as a map: what it holds on screen, or its text when it holds no items. Drafts and form values never enter context. */
export const page_context = (route, { on_screen = in_window } = {}) => {
  const page = document.querySelector('section[aria-label="Current page"]')
  const copy = /** @type {Element | undefined} */ (page?.cloneNode(true))
  copy
    ?.querySelectorAll(
      'header, footer, nav, menu, aside, button, svg, form, input, textarea, select, [contenteditable], [hidden], [aria-hidden="true"], dialog:not([open]), script, style, .mermaid'
    )
    .forEach(element => element.remove())
  const text = readable_text(copy)
  const items = page ? page_items(page, on_screen) : []
  const types = page_types(items)
  const note = page_note(route, page)
  const names = named_items(
    text,
    new Set(items.map(element => element.getAttribute('itemid'))),
    note?.itemid
  )
  return {
    origin: location.origin,
    path: `${route.path}${route.hash || ''}`,
    title: page_label(page) || (route.path === '/' ? 'Thoughts' : route.path),
    person: signed_in(),
    ...(note ? { note } : {}),
    ...(names.length
      ? { names: names.slice(0, NAMED_LIMIT), named: names.length }
      : {}),
    ...(items.length ? { types } : { text })
  }
}

/** Context travels in the saved user turn, so replay keeps its original page. */
export const contextual_message = (text, context) =>
  context ? `${page_html(context)}${CONTEXT_SEP}${text}` : text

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

/** Old JSON and malformed envelopes remain visible; plain messages stay whole. */
export const read_contextual_message = text => {
  if (text.startsWith('{')) {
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
  if (!text.startsWith(PAGE_OPEN)) return { text }
  const end = text.indexOf(PAGE_CLOSE)
  if (end < 0) return { text }
  const rest = text.slice(end + PAGE_CLOSE.length)
  if (!rest.startsWith(CONTEXT_SEP)) return { text }
  try {
    const context = read_page_html(text.slice(0, end + PAGE_CLOSE.length))
    if (
      !context ||
      typeof context.path !== 'string' ||
      typeof context.title !== 'string'
    )
      return { text }
    return { text: rest.slice(CONTEXT_SEP.length), context }
  } catch {
    return { text }
  }
}
