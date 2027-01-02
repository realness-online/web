/** @fileoverview n3: a poster's vault file read back as the files the app loads, the poster, its shadows, and each geology layer, by their own itemids. */

/** @typedef {import('@/types').Id} Id */

import { as_poster_id, as_layer_id } from '@/utils/itemid'
import { geology_layers } from '@/use/poster'

const SVG_NS = 'http://www.w3.org/2000/svg'
const SHADES = ['light', 'regular', 'medium', 'bold']

/**
 * @param {string} tag
 * @param {Record<string, string | null>} attributes
 * @param {Element[]} children
 */
const element_of = (tag, attributes, children = []) => {
  const made = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attributes))
    if (value !== null) made.setAttribute(name, value)
  made.append(...children)
  return made
}

/**
 * @param {Element} source
 * @param {string} itemprop
 */
const as_prop = (source, itemprop) => {
  const copy = /** @type {Element} */ (source.cloneNode(true))
  for (const name of ['id', 'data-shade', 'mask', 'fill', 'fill-opacity'])
    copy.removeAttribute(name)
  copy.setAttribute('itemprop', itemprop)
  return copy
}

/**
 * The shadows file: each shade path and the background, by itemprop.
 * @param {Element} root
 * @param {string} viewbox
 * @param {Id} itemid
 */
const shadows_of = (root, viewbox, itemid) => {
  const shadows = root.querySelector(':scope > g[itemprop="shadows"]')
  if (!shadows) return null
  const props = [...shadows.children]
    .filter(child =>
      [...SHADES, 'background'].includes(child.getAttribute('data-shade') ?? '')
    )
    .map(child => as_prop(child, child.getAttribute('data-shade') ?? ''))
  const transform = shadows.getAttribute('transform')
  const inner = transform ? [element_of('g', { transform }, props)] : props
  return element_of(
    'symbol',
    { itemid, itemscope: '', itemtype: '/shadows', viewBox: viewbox },
    inner
  )
}

/**
 * One geology layer's file: its paths in a symbol.
 * @param {Element} root
 * @param {string} viewbox
 * @param {string} layer
 * @param {Id} itemid
 */
const layer_of = (root, viewbox, layer, itemid) => {
  const group = root.querySelector(
    `:scope > g[itemprop="layers"] > g[itemprop="${layer}"]`
  )
  if (!group) return null
  const paths = [...group.children].map(
    path => /** @type {Element} */ (path.cloneNode(true))
  )
  const transform = group.getAttribute('transform')
  const inner = transform ? [element_of('g', { transform }, paths)] : paths
  return element_of(
    'symbol',
    { itemid, itemscope: '', itemtype: `/${layer}`, viewBox: viewbox },
    inner
  )
}

/**
 * The poster file: its frame and its color stops.
 * @param {Element} root
 * @param {string} viewbox
 * @param {Id} itemid
 */
const poster_of = (root, viewbox, itemid) => {
  const stops = [
    ...root.querySelectorAll(':scope > defs > * > stop[itemprop]')
  ].map(stop => /** @type {Element} */ (stop.cloneNode(true)))
  return element_of(
    'svg',
    {
      itemid,
      itemscope: '',
      itemtype: '/posters',
      viewBox: viewbox,
      preserveAspectRatio: 'xMidYMid slice'
    },
    [element_of('defs', {}, stops)]
  )
}

/**
 * The file the app asks for, rebuilt from the poster's vault file.
 * @param {string} svg the vault file
 * @param {Id} itemid the poster, `.../shadows`, or `.../sediment` and the rest
 * @returns {string | null}
 */
export const html_from_base = (svg, itemid) => {
  const poster = as_poster_id(itemid) ?? itemid
  const root = new DOMParser().parseFromString(
    svg.slice(Math.max(svg.indexOf('<svg'), 0)),
    'image/svg+xml'
  ).documentElement
  if (root.getAttribute('itemid') !== poster) return null
  const viewbox = root.getAttribute('viewBox') ?? ''
  /** @type {Element | null} */
  let made = null
  if (itemid === poster) made = poster_of(root, viewbox, poster)
  else if (itemid === as_layer_id(poster, 'shadows'))
    made = shadows_of(root, viewbox, itemid)
  else {
    const layer = geology_layers.find(
      each => itemid === as_layer_id(poster, each)
    )
    if (layer) made = layer_of(root, viewbox, layer, itemid)
  }
  return made ? new XMLSerializer().serializeToString(made) : null
}
