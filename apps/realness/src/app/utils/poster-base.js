/** @fileoverview The base poster: shapes and fills from a poster's data, as one SVG string. Strokes, edges, lightbars, and motion are drawn on top by the app. */

/** @typedef {import('@/types').Id} Id */

import { as_query_id, as_layer_id } from '@/utils/itemid'
import { hydrate, get_item } from '@/utils/item'
import { color_to_hsla, css_color_to_color } from '@/utils/colors'
import { shadow_luminosity } from '@/utils/shadow-values'
import { geology_layers } from '@/use/poster'

/** Where a poster's shapes live on a page: the hidden companion SVG, or the base SVG on screen. */
export const POSTER_SHAPES =
  'svg[data-poster-symbol-defs], g[data-poster-base] > svg'

const SVG_NS = 'http://www.w3.org/2000/svg'
const POSTER_TYPE = 'https://realness.online/posters'
const FILL_OPACITY = 0.9
const CUTOUT_REST_OPACITY = 0.5
const SHADES = ['light', 'regular', 'medium', 'bold']
/** The stop `as-gradients.vue` paints with when a poster stores none. */
const DEFAULT_STOP = {
  offset: '0',
  color: color_to_hsla({ h: 300, s: 1, l: 2, a: 1 })
}
const CUTOUT_ATTRIBUTES = [
  'd',
  'fill',
  'fill-rule',
  'fill-opacity',
  'transform'
]

const VERTICAL = { x1: '0', x2: '0', y1: '0', y2: '100%' }
const HORIZONTAL = { x1: '0', x2: '100%', y1: '0', y2: '0' }
const USER_SPACE = { gradientUnits: 'userSpaceOnUse' }

/**
 * The gradients the base paints with, as `as-gradients.vue` defines them.
 * @type {{ name: string, tag: string, stops: 'radial' | 'vertical' | 'horizontal', luminosity: number, floor?: number, attributes: Record<string, string> }[]}
 */
const PAINTS = [
  {
    name: 'radial-background',
    tag: 'radialGradient',
    stops: 'radial',
    luminosity: shadow_luminosity.background,
    floor: 13,
    attributes: USER_SPACE
  },
  {
    name: 'vertical-background',
    tag: 'linearGradient',
    stops: 'vertical',
    luminosity: shadow_luminosity.background,
    attributes: { ...USER_SPACE, ...VERTICAL }
  },
  {
    name: 'vertical-light',
    tag: 'linearGradient',
    stops: 'vertical',
    luminosity: shadow_luminosity.light,
    floor: 21,
    attributes: { ...USER_SPACE, ...VERTICAL }
  },
  {
    name: 'vertical-medium',
    tag: 'linearGradient',
    stops: 'vertical',
    luminosity: shadow_luminosity.medium,
    attributes: { ...USER_SPACE, ...VERTICAL }
  },
  {
    name: 'vertical-bold',
    tag: 'linearGradient',
    stops: 'vertical',
    luminosity: shadow_luminosity.bold,
    attributes: VERTICAL
  },
  {
    name: 'horizontal-background',
    tag: 'linearGradient',
    stops: 'horizontal',
    luminosity: shadow_luminosity.background,
    attributes: { ...HORIZONTAL, ...USER_SPACE }
  },
  {
    name: 'horizontal-regular',
    tag: 'linearGradient',
    stops: 'horizontal',
    luminosity: shadow_luminosity.regular,
    floor: 18,
    attributes: { ...USER_SPACE, ...HORIZONTAL }
  }
]

/** Each shade's fill and mask, as `as-symbol-shadow.vue` paints them. */
const SHADE_PAINT = {
  light: { fill: 'vertical-light', mask: 'horizontal-mask' },
  regular: { fill: 'horizontal-regular', mask: 'radial-mask' },
  medium: { fill: 'vertical-medium', mask: 'vertical-mask' },
  bold: { fill: 'vertical-bold', mask: 'horizontal-mask' }
}

const MASKS = [
  ['horizontal-mask', 'horizontal-background'],
  ['radial-mask', 'radial-background'],
  ['vertical-mask', 'vertical-background']
]

/**
 * @param {unknown} value
 * @returns {string}
 */
const escape = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

/**
 * @param {Record<string, unknown>} attributes
 * @returns {string}
 */
const attrs = attributes =>
  Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join('')

/**
 * @param {string} tag
 * @param {Record<string, unknown>} attributes
 * @param {string} [inner]
 * @returns {string}
 */
const element = (tag, attributes, inner = '') =>
  inner
    ? `<${tag}${attrs(attributes)}>${inner}</${tag}>`
    : `<${tag}${attrs(attributes)}/>`

/**
 * @typedef {{ offset: string, color: ReturnType<typeof css_color_to_color> }} Stop
 */

/**
 * @param {unknown} stops stored `<stop>` elements
 * @returns {Stop[]}
 */
const as_stops = stops =>
  (Array.isArray(stops) ? stops : [])
    .filter(stop => stop?.getAttribute?.('stop-color'))
    .map(stop => ({
      color: css_color_to_color(stop.getAttribute('stop-color')),
      offset: String(stop.getAttribute('offset') ?? '0').replace('%', '')
    }))

/**
 * Stops at one luminosity, as `as-stops.vue` makes them.
 * @param {Stop[]} stops
 * @param {number} luminosity
 * @param {number} [floor]
 * @returns {string}
 */
const shaded_stops = (stops, luminosity, floor) =>
  (stops.length ? stops : [DEFAULT_STOP])
    .map(stop => {
      const saturation = floor && stop.color.s < floor ? floor : stop.color.s
      const { oklch } = color_to_hsla({
        h: stop.color.h,
        s: saturation,
        l: luminosity,
        a: 1
      })
      return element('stop', { 'stop-color': oklch, offset: `${stop.offset}%` })
    })
    .join('')

/**
 * The stored stops, kept as data with their itemprop.
 * @param {Stop[]} stops
 * @param {string} itemprop
 * @returns {string}
 */
const data_stops = (stops, itemprop) =>
  stops
    .map(stop =>
      element('stop', {
        itemprop,
        'stop-color': stop.color.oklch,
        offset: `${stop.offset}%`
      })
    )
    .join('')

/**
 * Fit one viewBox inside another, centered, as a symbol's `meet` does.
 * @param {string | null | undefined} from
 * @param {string | null | undefined} to
 * @returns {string | undefined}
 */
export const viewbox_transform = (from, to) => {
  if (!from || !to || from === to) return undefined
  const [fx, fy, fw, fh] = from.split(/[\s,]+/).map(Number)
  const [tx, ty, tw, th] = to.split(/[\s,]+/).map(Number)
  const scale = Math.min(tw / fw, th / fh)
  const dx = tx + (tw - fw * scale) / 2 - fx * scale
  const dy = ty + (th - fh * scale) / 2 - fy * scale
  return `translate(${dx} ${dy}) scale(${scale})`
}

/**
 * @typedef {{
 *   id: Id
 *   viewbox: string
 *   horizontal?: Element[]
 *   vertical?: Element[]
 *   radial?: Element[]
 *   background?: Element
 *   light?: Element
 *   regular?: Element
 *   medium?: Element
 *   bold?: Element
 * }} Base_Poster
 */

/**
 * The base SVG for one poster.
 * @param {Base_Poster} poster the poster item with its shadow paths
 * @param {Record<string, Element | null | undefined>} [layers] each geology layer's stored `<symbol>`
 * @param {{ shadows_viewbox?: string | null }} [options]
 * @returns {string}
 */
const poster_base_svg = (poster, layers = {}, { shadows_viewbox } = {}) => {
  const q = as_query_id(poster.id)
  const shadows_q = as_query_id(as_layer_id(poster.id, 'shadows'))
  /** @param {string} layer */
  const layer_q = layer => as_query_id(as_layer_id(poster.id, layer))
  const url = name => `url(#${q}-${name})`
  const stops = {
    radial: as_stops(poster.radial),
    vertical: as_stops(poster.vertical),
    horizontal: as_stops(poster.horizontal)
  }
  const [x, y, width, height] = poster.viewbox.split(/[\s,]+/).map(Number)

  const data_gradients = [
    element(
      'radialGradient',
      { id: `${q}-radial`, ...USER_SPACE },
      data_stops(stops.radial, 'radial')
    ),
    element(
      'linearGradient',
      { id: `${q}-vertical`, ...USER_SPACE, ...VERTICAL },
      data_stops(stops.vertical, 'vertical')
    ),
    element(
      'linearGradient',
      { id: `${q}-horizontal`, ...HORIZONTAL, ...USER_SPACE },
      data_stops(stops.horizontal, 'horizontal')
    )
  ]
  const paints = PAINTS.map(paint =>
    element(
      paint.tag,
      { id: `${q}-${paint.name}`, ...paint.attributes },
      shaded_stops(stops[paint.stops], paint.luminosity, paint.floor)
    )
  )
  const masks = MASKS.map(([name, fill]) =>
    element(
      'mask',
      {
        id: `${q}-${name}`,
        maskUnits: 'userSpaceOnUse',
        maskContentUnits: 'userSpaceOnUse'
      },
      element('rect', { width: '100%', height: '100%', fill: url(fill) })
    )
  )

  const shades_drawn = SHADES.some(shade => poster[shade]?.getAttribute?.('d'))
  const background =
    shades_drawn || poster.background
      ? element('rect', {
          id: `${shadows_q}-background`,
          'data-shade': 'background',
          x,
          y,
          width,
          height,
          fill:
            /** @type {SVGElement | undefined} */ (poster.background)?.style
              ?.fill || url('radial-background'),
          'fill-opacity': '1'
        })
      : ''
  const shades = SHADES.filter(shade => poster[shade]?.getAttribute?.('d'))
    .map(shade => {
      const path = /** @type {Element} */ (poster[shade])
      return element('path', {
        id: `${shadows_q}-${shade}`,
        'data-shade': shade,
        d: path.getAttribute('d'),
        fill:
          /** @type {SVGElement} */ (path).style?.fill ||
          url(SHADE_PAINT[shade].fill),
        'fill-opacity': FILL_OPACITY,
        'fill-rule': 'evenodd',
        mask: url(SHADE_PAINT[shade].mask)
      })
    })
    .join('')
  const has_shadows = Boolean(background || shades)
  const shadows = has_shadows
    ? element(
        'g',
        {
          id: shadows_q,
          itemprop: 'shadows',
          transform: viewbox_transform(shadows_viewbox, poster.viewbox)
        },
        background + shades
      )
    : ''

  const drawn = geology_layers.filter(layer => layers[layer]?.children?.length)
  const geology = drawn.map(layer => {
    const symbol = /** @type {Element} */ (layers[layer])
    const paths = [...symbol.children]
      .filter(child => child.localName === 'path')
      .map(path =>
        element(
          'path',
          Object.fromEntries(
            CUTOUT_ATTRIBUTES.map(name => [name, path.getAttribute(name)])
          )
        )
      )
      .join('')
    return element(
      'g',
      {
        id: layer_q(layer),
        itemprop: layer,
        opacity: CUTOUT_REST_OPACITY,
        transform: viewbox_transform(
          symbol.getAttribute('viewBox') ?? symbol.getAttribute('viewbox'),
          poster.viewbox
        )
      },
      paths
    )
  })

  const drawing = [
    shadows,
    ...(geology.length
      ? [element('g', { itemprop: 'layers' }, geology.join(''))]
      : [])
  ]

  return element(
    'svg',
    {
      xmlns: SVG_NS,
      itemscope: '',
      itemtype: POSTER_TYPE,
      itemid: poster.id,
      viewBox: poster.viewbox,
      preserveAspectRatio: 'xMidYMid slice'
    },
    element('defs', {}, [...data_gradients, ...paints, ...masks].join('')) +
      drawing.join('')
  )
}

/**
 * @param {string | null | undefined} html
 * @param {string} itemid
 * @returns {Element | null}
 */
const stored_element = (html, itemid) => {
  if (!html) return null
  return hydrate(html)?.querySelector(`[itemid="${itemid}"]`) ?? null
}

/**
 * The base SVG from a poster's stored files.
 * @param {Id} itemid
 * @param {{ poster: string, shadows?: string | null, layers?: Record<string, string | null | undefined> }} files
 * @returns {string}
 */
export const poster_base_from_html = (itemid, files) => {
  const poster = /** @type {Base_Poster} */ (
    /** @type {unknown} */ (get_item(files.poster, itemid))
  )
  if (!poster) throw new Error(`${itemid}: no poster item in its file`)
  const shadows_id = as_layer_id(itemid, 'shadows')
  const shadows = files.shadows ? get_item(files.shadows, shadows_id) : null
  const shadows_element = stored_element(files.shadows, shadows_id)
  const merged = { ...poster, id: itemid }
  if (shadows)
    for (const prop of ['background', ...SHADES])
      if (shadows[prop]) merged[prop] = shadows[prop]
  /** @type {Record<string, Element | null>} */
  const layers = {}
  for (const layer of geology_layers) {
    const id = as_layer_id(itemid, layer)
    layers[layer] = stored_element(files.layers?.[layer], id)
  }
  return poster_base_svg(merged, layers, {
    shadows_viewbox:
      shadows_element?.getAttribute('viewBox') ??
      shadows_element?.getAttribute('viewbox')
  })
}
