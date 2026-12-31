/**
 * Microdata read the WHATWG way, from a small HTML tree. One value of a
 * property comes back plain; two or more come back as a list in page order.
 * An item inside an item comes back as its own object.
 *
 * https://html.spec.whatwg.org/multipage/microdata.html
 */

/**
 * @typedef {{ tag: string, attrs: Record<string, string>,
 *   children: Array<Node | string>, parent: Node | null }} Node
 * @typedef {string | Item | Array<string | Item>} Value
 * @typedef {{ [name: string]: Value }} Item
 */

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr'
])
const RAW = new Set(['script', 'style', 'textarea', 'title'])
const NAMED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0'
}

/** @param {string} text */
const decode = text =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name) => {
    if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole
    const hex = name[1] === 'x' || name[1] === 'X'
    return String.fromCodePoint(
      Number(hex ? `0x${name.slice(2)}` : name.slice(1))
    )
  })

const TAG =
  /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/y
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

/**
 * A tree of elements and text. Well-formed generated HTML or SVG; a stray
 * close tag closes up to its match, an unmatched one is ignored.
 * @param {string} html
 * @returns {Node}
 */
export const parse_html = html => {
  /** @type {Node} */
  const root = { tag: '#root', attrs: {}, children: [], parent: null }
  let open = root
  let at = 0
  const text = String(html)
  while (at < text.length) {
    const lt = text.indexOf('<', at)
    if (lt === -1) {
      open.children.push(decode(text.slice(at)))
      break
    }
    if (lt > at) open.children.push(decode(text.slice(at, lt)))
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + '<!--'.length)
      at = end === -1 ? text.length : end + 3
      continue
    }
    if (text[lt + 1] === '!' || text[lt + 1] === '?') {
      const end = text.indexOf('>', lt)
      at = end === -1 ? text.length : end + 1
      continue
    }
    TAG.lastIndex = lt
    const match = TAG.exec(text)
    if (!match) {
      open.children.push('<')
      at = lt + 1
      continue
    }
    at = TAG.lastIndex
    const [, closing, raw_tag, raw_attrs, self_closing] = match
    const tag = raw_tag.toLowerCase()
    if (closing) {
      let node = open
      while (node !== root && node.tag !== tag)
        node = /** @type {Node} */ (node.parent)
      if (node !== root) open = /** @type {Node} */ (node.parent)
      continue
    }
    /** @type {Record<string, string>} */
    const attrs = {}
    for (const [, name, double, single, bare] of raw_attrs.matchAll(ATTR))
      attrs[name.toLowerCase()] = decode(double ?? single ?? bare ?? '')
    /** @type {Node} */
    const node = { tag, attrs, children: [], parent: open }
    open.children.push(node)
    if (self_closing || VOID.has(tag)) continue
    if (RAW.has(tag)) {
      const close = new RegExp(`</${tag}`, 'ig')
      close.lastIndex = at
      const end = close.exec(text)?.index ?? -1
      const stop = end === -1 ? text.length : end
      node.children.push(
        tag === 'script' || tag === 'style'
          ? text.slice(at, stop)
          : decode(text.slice(at, stop))
      )
      at = end === -1 ? text.length : text.indexOf('>', end) + 1
      continue
    }
    open = node
  }
  return root
}

let last_html = ''
let last_root = parse_html('')

/** @param {string} html */
const parse_last = html => {
  if (html !== last_html) {
    last_root = parse_html(html)
    last_html = html
  }
  return last_root
}

/** @param {Node | string} node @returns {string} */
const text_of = node =>
  typeof node === 'string' ? node : node.children.map(text_of).join('')

/** @param {string | undefined} value */
const tokens = value => (value ?? '').split(/\s+/).filter(Boolean)

/** @param {Node} node @param {(node: Node) => void} visit */
const walk = (node, visit) => {
  for (const child of node.children)
    if (typeof child !== 'string') {
      visit(child)
      walk(child, visit)
    }
}

const SRC = new Set([
  'audio',
  'embed',
  'iframe',
  'img',
  'source',
  'track',
  'video'
])
const HREF = new Set(['a', 'area', 'link'])

/**
 * The property elements of one item, in tree order, following `itemref`.
 * @param {Node} item
 * @param {Map<string, Node>} ids
 */
const properties_of = (item, ids) => {
  /** @type {Node[]} */
  const found = []
  const seen = new Set([item])
  /** @param {Node} node */
  const crawl = node => {
    for (const child of node.children) {
      if (typeof child === 'string' || seen.has(child)) continue
      seen.add(child)
      if ('itemprop' in child.attrs) found.push(child)
      if (!('itemscope' in child.attrs)) crawl(child)
    }
  }
  crawl(item)
  for (const id of tokens(item.attrs.itemref)) {
    const ref = ids.get(id)
    if (!ref || seen.has(ref)) continue
    seen.add(ref)
    if ('itemprop' in ref.attrs) found.push(ref)
    if (!('itemscope' in ref.attrs)) crawl(ref)
  }
  return found
}

/**
 * @param {Node} node
 * @param {Map<string, Node>} ids
 * @param {Set<Node>} path
 * @returns {string | Item}
 */
const value_of = (node, ids, path) => {
  if ('itemscope' in node.attrs) return item_of(node, ids, path)
  const { tag, attrs } = node
  if (tag === 'meta') return attrs.content ?? ''
  if (SRC.has(tag)) return attrs.src ?? ''
  if (HREF.has(tag)) return attrs.href ?? ''
  if (tag === 'object') return attrs.data ?? ''
  if (tag === 'data' || tag === 'meter') return attrs.value ?? ''
  if (tag === 'time' && 'datetime' in attrs) return attrs.datetime
  return text_of(node)
}

/**
 * One item's properties. A name seen once holds its value; seen again it
 * becomes a list.
 * @param {Node} node
 * @param {Map<string, Node>} ids
 * @param {Set<Node>} [path]
 * @returns {Item}
 */
const item_of = (node, ids, path = new Set()) => {
  /** @type {Item} */
  const item = {}
  if (path.has(node)) return item
  const inner = new Set(path).add(node)
  for (const prop of properties_of(node, ids)) {
    const value = value_of(prop, ids, inner)
    for (const name of tokens(prop.attrs.itemprop))
      if (!(name in item)) item[name] = value
      else if (Array.isArray(item[name])) item[name].push(value)
      else item[name] = [item[name], value]
  }
  return item
}

/**
 * Every item whose `itemtype` names `type`, in page order, nested ones
 * included. Without a type, the top-level items.
 * @param {string | Node} html
 * @param {string} [type] the itemtype; `plan` matches `/plan`
 * @returns {Item[]}
 */
export const microdata = (html, type) => {
  const root = typeof html === 'string' ? parse_last(html) : html
  /** @type {Map<string, Node>} */
  const ids = new Map()
  /** @type {Node[]} */
  const items = []
  const wanted =
    type && (type.startsWith('/') || type.includes(':') ? type : `/${type}`)
  walk(root, node => {
    if (node.attrs.id && !ids.has(node.attrs.id)) ids.set(node.attrs.id, node)
    if (!('itemscope' in node.attrs)) return
    if (
      wanted
        ? tokens(node.attrs.itemtype).includes(wanted)
        : !('itemprop' in node.attrs)
    )
      items.push(node)
  })
  return items.map(node => item_of(node, ids))
}
