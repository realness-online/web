/** @typedef {import('@/types').Id} Id */

import { as_layer_id } from '@/utils/itemid'
import { POSTER_SHAPES } from '@/utils/poster-base'
import { OUTLINE } from '@/utils/poster-stroke'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * A base shape group as the `<symbol>` the export and 3D readers expect: the
 * layer's itemid, and each shape named by its shade.
 * @param {Element} group
 * @param {Id} poster_id
 * @returns {Element}
 */
export const base_group_as_symbol = (group, poster_id) => {
  const layer = group.getAttribute('itemprop') ?? ''
  const symbol = group.ownerDocument.createElementNS(SVG_NS, 'symbol')
  symbol.setAttribute('id', group.id)
  symbol.setAttribute('itemid', as_layer_id(poster_id, layer))
  const group_transform = group.getAttribute('transform')
  for (const child of group.children) {
    const copy = /** @type {Element} */ (child.cloneNode(true))
    const shade = copy.getAttribute('data-shade')
    if (shade) copy.setAttribute('itemprop', shade)
    if (group_transform)
      copy.setAttribute(
        'transform',
        `${group_transform} ${copy.getAttribute('transform') ?? ''}`.trim()
      )
    symbol.append(copy)
  }
  return symbol
}

const LIVE_ATTRIBUTES = ['fill', 'fill-opacity', 'opacity']

const OUTLINE_ATTRIBUTES = [
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray'
]

/**
 * Give a base shade the look the page draws it with: the fades the toggles
 * set, and the stroke its outline on top draws with. An export or the 3D
 * scene reads these off the shape, as it did before.
 * @param {Element} symbol
 * @param {Element} svg_element
 * @returns {Element}
 */
const with_outlines = (symbol, svg_element) => {
  for (const shade of symbol.querySelectorAll('[data-shade]')) {
    const live = svg_element.querySelector(`[id="${shade.id}"]`)
    if (live) {
      const look = getComputedStyle(live)
      for (const name of LIVE_ATTRIBUTES) {
        const value = look.getPropertyValue(name)
        if (value) shade.setAttribute(name, value)
      }
    }
    const outline = svg_element.querySelector(`[id="${shade.id}${OUTLINE}"]`)
    if (!outline) continue
    for (const name of OUTLINE_ATTRIBUTES) {
      const value = outline.getAttribute(name)
      if (value !== null) shade.setAttribute(name, value)
    }
  }
  return symbol
}

/**
 * Copy `<symbol>` nodes from the poster's hidden companion SVG (`data-poster-symbol-defs`)
 * into `svg_clone`'s existing `<defs>` when `include_symbol(id)` is true, so `<use href="#…">`
 * resolves in exports (flat SVG download, PSD raster, canvas raster). No-op if `<defs>` is missing.
 *
 * @param {SVGSVGElement} svg_clone - Working clone (mutated: symbols appended to defs)
 * @param {SVGSVGElement} svg_element - Live poster root (used for `closest('figure:has([itemtype$="/VisualArtwork"])')`)
 * @param {(symbol_id: string | null) => boolean} include_symbol
 */
export const merge_poster_hidden_symbols = (
  svg_clone,
  svg_element,
  include_symbol
) => {
  const figure = svg_element.closest('figure:has([itemtype$="/VisualArtwork"])')
  if (!figure) return
  const hidden_svg = figure.querySelector(POSTER_SHAPES)
  if (!hidden_svg) return
  const defs =
    svg_clone.querySelector(':scope > defs') ?? svg_clone.querySelector('defs')
  if (!defs) return
  const poster_id = /** @type {Id} */ (svg_element.getAttribute('itemid'))
  const base_defs = hidden_svg.querySelectorAll(':scope > defs > *')
  const paints = [...base_defs].filter(paint =>
    ['linearGradient', 'radialGradient', 'mask'].includes(paint.localName)
  )
  const base_groups = [
    ...hidden_svg.querySelectorAll(
      ':scope > g[itemprop="shadows"], :scope > g[itemprop="layers"] > g[itemprop]'
    )
  ].map(group =>
    with_outlines(base_group_as_symbol(group, poster_id), svg_element)
  )
  paints.forEach(paint => defs.appendChild(paint.cloneNode(true)))
  const symbols = [...hidden_svg.querySelectorAll('symbol'), ...base_groups]
  symbols.forEach(symbol => {
    const symbol_id = symbol.getAttribute('id')
    if (include_symbol(symbol_id)) defs.appendChild(symbol.cloneNode(true))
  })
}

/**
 * Rasterize a poster SVG (with the same prep as full-size export) to a canvas.
 * @param {SVGSVGElement} svg_element
 * @param {number} width
 * @param {number} height
 * @param {{ fit?: 'meet' | 'slice' }} [options] - `slice` fills the frame and
 *   crops, for frames with an aspect ratio of their own (social previews)
 * @returns {Promise<OffscreenCanvas>}
 */
export const render_complete_poster_to_canvas = async (
  svg_element,
  width,
  height,
  { fit = 'meet' } = {}
) => {
  const svg_clone = /** @type {SVGSVGElement} */ (svg_element.cloneNode(true))

  const hidden_elements = svg_clone.querySelectorAll(
    '[style*="visibility: hidden"]'
  )
  hidden_elements.forEach(el => el.remove())

  const vue_components = svg_clone.querySelectorAll('as-animation')
  vue_components.forEach(component => component.remove())

  svg_clone.setAttribute('width', String(width))
  svg_clone.setAttribute('height', String(height))
  svg_clone.setAttribute('preserveAspectRatio', `xMidYMid ${fit}`)
  svg_clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')

  merge_poster_hidden_symbols(svg_clone, svg_element, () => true)

  const svg_data = new XMLSerializer().serializeToString(svg_clone)
  const svg_blob = new Blob([svg_data], { type: 'image/svg+xml' })
  const svg_url = URL.createObjectURL(svg_blob)

  const img = new Image()
  await new Promise((resolve, reject) => {
    img.onload = resolve
    img.onerror = reject
    img.src = svg_url
  })

  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('render poster: 2d canvas context unavailable')
  ctx.drawImage(img, 0, 0, width, height)
  URL.revokeObjectURL(svg_url)

  return canvas
}
