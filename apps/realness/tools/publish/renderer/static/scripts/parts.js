const HEX = 16

const escape = text =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
const WEB = /^https?:\/\//

/** The states a job part may show; anything else reads as waiting. */
const JOB_STATES = new Set(['waiting', 'running', 'done', 'failed'])

/**
 * A job fence's `key: value` lines, rendered as one small card: the job's
 * name, its state, and the last line it said. Every value is escaped, so a
 * reply can name a job and nothing more.
 * @param {string} text Raw fence text, unescaped.
 * @returns {string | null} Job HTML, or null when the fence names no job.
 */
export const job_html = text => {
  const fields = {}
  for (const line of text.split('\n')) {
    const found = /^\s*([a-z_]+)\s*:\s*(.*)$/i.exec(line)
    if (found)
      fields[found[1].toLowerCase()] = found[2].trim().replace(/^"|"$/g, '')
  }
  const name = fields.job || fields.name
  if (!name) return null
  const state = JOB_STATES.has(fields.state ?? '') ? fields.state : 'waiting'
  return `<figure itemprop="job" itemscope itemtype="/job"><strong itemprop="name">${escape(name)}</strong><span itemprop="status">${escape(state)}</span>${fields.last ? `<p itemprop="said">${escape(fields.last)}</p>` : ''}</figure>`
}

/**
 * A cardlink fence's `key: value` lines, as the Obsidian plugin writes them
 * from the page's own metadata, rendered as a link card. No fetch.
 * @param {string} text Raw fence text, unescaped.
 * @param {{images?: boolean}} [options] `images: false` keeps the reader's
 *   address from remote halos, as chat needs.
 * @returns {string | null} Card HTML, or null when the url is not a web link.
 */
export const card_html = (text, { images = true } = {}) => {
  const fields = {}
  for (const line of text.split('\n')) {
    const found = /^\s*([a-z_]+)\s*:\s*(.*)$/i.exec(line)
    if (found)
      fields[found[1].toLowerCase()] = found[2].trim().replace(/^"|"$/g, '')
  }
  if (!WEB.test(fields.url ?? '')) return null
  const host = fields.host || new URL(fields.url).hostname
  const title = fields.title || fields.url
  const description = fields.description
    ? `<p itemprop="description">${escape(fields.description)}</p>`
    : ''
  const remote = name => images && WEB.test(fields[name] ?? '')
  const icon = remote('favicon')
    ? `<img src="${escape(fields.favicon)}" alt="" loading="lazy" width="16" height="16">`
    : ''
  const image = remote('image')
    ? `<img itemprop="image" src="${escape(fields.image)}" alt="" loading="lazy">`
    : ''
  return `<a itemprop="url" href="${escape(fields.url)}"><figure>${image}<figcaption>${icon}<strong itemprop="name">${escape(title)}</strong><span itemprop="provider">${escape(host)}</span>${description}</figcaption></figure></a>`
}

/**
 * oklch or any CSS color to the `#rrggbb` Mermaid needs: it writes its own
 * `<style>` block from fixed hex, so a `var()` never reaches the arrowheads.
 * @param {string} value
 * @returns {string}
 */
export const to_hex = value => {
  if (!value) return value
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Mermaid colors require a 2D canvas context')
  context.fillStyle = '#000'
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map(channel => channel.toString(HEX).padStart(2, '0')).join('')}`
}

/**
 * The colors Mermaid cannot read from CSS. Chat still draws with Mermaid;
 * published pages use Pele. Strict security: labels stay text and click
 * handlers never bind.
 */
export const mermaid_config = () => {
  const css = getComputedStyle(document.documentElement)
  const color = name => to_hex(css.getPropertyValue(name).trim())
  const surface = color('--surface')
  const text = color('--text')
  const muted = color('--muted-text')
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: {
      background: surface,
      primaryColor: surface,
      primaryTextColor: text,
      primaryBorderColor: muted,
      lineColor: muted,
      textColor: text,
      nodeBorder: muted,
      clusterBkg: surface,
      clusterBorder: muted
    },
    flowchart: { curve: 'basis', padding: 18 }
  }
}

/**
 * Pele's color variables, each read from a Realness role on the page. Pele
 * writes its fallbacks on the svg, so the values go on the node above it.
 */
const PELE_ROLES = {
  '--pele-bg': '--surface',
  '--pele-surface': '--surface',
  '--pele-surface-alt': '--surface',
  '--pele-fg': '--text',
  '--pele-muted': '--muted-text',
  '--pele-line': '--muted-text',
  '--pele-border': '--muted-text',
  '--pele-accent': '--accent',
  '--pele-critical': '--emphasis',
  '--pele-error': '--emphasis',
  '--pele-series-1': '--water-fill',
  '--pele-series-2': '--clay-fill',
  '--pele-series-3': '--slate-fill',
  '--pele-series-4': '--ochre'
}

/**
 * Point a diagram at the page's color roles and body font, so Pele measures
 * the type the reader sees. Colors stay references, not values, so a
 * diagram follows the system's light and dark flip without redrawing.
 * @param {HTMLElement} node
 */
export const match_theme = node => {
  for (const [name, role] of Object.entries(PELE_ROLES))
    node.style.setProperty(name, `var(${role})`)
  const font = getComputedStyle(document.body).fontFamily
  node.style.setProperty('--pele-font', font)
  node.style.setProperty('--pele-font-mono', font)
}

/**
 * Drop the `classDef` lines a source carries. Their colors would become
 * inline styles; diagrams.css chooses status colors from the `class` lines,
 * which stay.
 * @param {string} source
 * @returns {string}
 */
export const without_class_defs = source =>
  source
    .split('\n')
    .filter(line => line.trim().slice(0, 8) !== 'classDef')
    .join('\n')

/**
 * Draw `pre.mermaid` parts into SVG with Pele. The caller supplies Pele, so a
 * page can load its own copy and a bundle can import one. Pele's zoom buttons
 * stay off; plan pages expand a diagram on click instead.
 * @param {HTMLElement[]} nodes
 * @param {() => Promise<{mount: Function}>} load
 */
export const draw_diagrams = async (nodes, load) => {
  if (!nodes.length) return
  const pele = await load()
  for (const node of nodes) {
    const source = without_class_defs(node.textContent)
    node.replaceChildren()
    match_theme(node)
    pele.mount(node, source, { zoom: false })
  }
}

/**
 * Drop the inline fills Mermaid writes in chat, so the theme colors show.
 * @param {ParentNode} root
 */
export const plain_shapes = root => {
  for (const shape of root.querySelectorAll(
    '.node :is(rect, polygon, path, circle)'
  ))
    shape.removeAttribute('style')
}
