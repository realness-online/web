/** @typedef {import('@/types').Id} Id */
import { writePsd as write_psd } from 'ag-psd'
import { as_layer_id, as_query_id, as_fragment_id } from '@/utils/itemid'
import { merge_poster_hidden_symbols } from '@/utils/poster-canvas'
import { OUTLINE, STROKE_OPACITY } from '@/utils/poster-stroke'

const FOUR_K_WIDTH = 3840

const is_ios = () => {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua)
}

const REDUCED_WIDTH_IOS = 1920
const OPACITY_FOREGROUND_LAYER = 0.9

const get_target_width = () => {
  if (is_ios()) return REDUCED_WIDTH_IOS
  return FOUR_K_WIDTH
}

const CUTOUT_LAYER_NAMES = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']
const stroke_layer_names = ['light', 'regular', 'medium', 'bold']

/**
 * @param {SVGSVGElement} svg_clone
 */
const strip_clone_noise = svg_clone => {
  svg_clone
    .querySelectorAll('[style*="visibility: hidden"]')
    .forEach(el => el.remove())
  svg_clone
    .querySelectorAll('as-animation')
    .forEach(component => component.remove())
  svg_clone
    .querySelectorAll('[id^="lightbar"], rect[fill*="lightbar"]')
    .forEach(el => el.remove())
  svg_clone.querySelectorAll('g[data-edges]').forEach(el => el.remove())
}

/**
 * @param {SVGSVGElement} svg_clone
 * @param {number} width
 * @param {number} height
 */
const size_clone_to_canvas = (svg_clone, width, height) => {
  svg_clone.setAttribute('width', String(width))
  svg_clone.setAttribute('height', String(height))
  svg_clone.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  svg_clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
}

/**
 * @param {Id} poster_id
 * @returns {Set<string>}
 */
const cutout_symbol_query_ids = poster_id =>
  new Set(
    CUTOUT_LAYER_NAMES.map(layer_name =>
      as_query_id(as_layer_id(poster_id, layer_name))
    )
  )

/**
 * Clone for core or stroke raster: strip noise, drop cutout `<use>`s, size, merge defs minus cutout symbols.
 * @param {SVGSVGElement} svg_element
 * @param {Id} poster_id
 * @param {number} width
 * @param {number} height
 */
const clone_poster_svg_for_shadow_raster = (
  svg_element,
  poster_id,
  width,
  height
) => {
  const svg_clone = /** @type {SVGSVGElement} */ (svg_element.cloneNode(true))
  strip_clone_noise(svg_clone)
  svg_clone
    .querySelectorAll(
      'use[itemprop="sediment"], use[itemprop="sand"], use[itemprop="gravel"], use[itemprop="rocks"], use[itemprop="boulders"]'
    )
    .forEach(el => el.remove())
  size_clone_to_canvas(svg_clone, width, height)
  const exclude_ids = cutout_symbol_query_ids(poster_id)
  merge_poster_hidden_symbols(
    svg_clone,
    svg_element,
    symbol_id => !!(symbol_id && !exclude_ids.has(symbol_id))
  )
  return svg_clone
}

/**
 * Clone for cutout mosaic layers: strip noise, remove shadow `<use>`, size, merge defs except shadows symbol.
 * @param {SVGSVGElement} svg_element
 * @param {Id} poster_id
 * @param {number} width
 * @param {number} height
 */
const clone_poster_svg_for_cutout_raster = (
  svg_element,
  poster_id,
  width,
  height
) => {
  const svg_clone = /** @type {SVGSVGElement} */ (svg_element.cloneNode(true))
  strip_clone_noise(svg_clone)
  const shadow_use = svg_clone.querySelector('use[itemprop="shadow"]')
  if (shadow_use) shadow_use.remove()
  size_clone_to_canvas(svg_clone, width, height)
  const shadow_layer_id = as_layer_id(poster_id, 'shadows')
  const shadow_symbol_id = as_query_id(shadow_layer_id)
  merge_poster_hidden_symbols(
    svg_clone,
    svg_element,
    symbol_id => symbol_id !== shadow_symbol_id
  )
  return svg_clone
}

/**
 * Serialize a (sub) SVG subtree to pixels.
 * @param {SVGSVGElement} layer_clone
 * @param {number} width
 * @param {number} height
 * @returns {Promise<ImageData>}
 */
const raster_svg_clone_to_image_data = async (layer_clone, width, height) => {
  const svg_data = new XMLSerializer().serializeToString(layer_clone)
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
  if (!ctx) throw new Error('Failed to get 2d context')
  ctx.drawImage(img, 0, 0, width, height)
  const image_data = ctx.getImageData(0, 0, width, height)
  URL.revokeObjectURL(svg_url)
  img.src = ''
  return image_data
}

/**
 * @param {SVGSVGElement} svg_element
 * @param {number} target_width
 */
const poster_raster_dimensions = (svg_element, target_width) => {
  const viewbox = svg_element.viewBox.baseVal
  const aspect_ratio = viewbox.width / viewbox.height
  const width = target_width
  const height = Math.round(target_width / aspect_ratio)
  return { width, height }
}

/**
 * The whole poster as one picture: the layers stacked bottom to top at their
 * opacities. Preview and Finder show only this picture, and ag-psd does not
 * make it from the layers.
 * @param {Array<{imageData: ImageData, opacity?: number}>} layers bottom first
 * @param {number} width
 * @param {number} height
 * @returns {ImageData}
 */
const composite_image_data = (layers, width, height) => {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  const sheet = new OffscreenCanvas(width, height)
  const sheet_context = sheet.getContext('2d')
  if (!context || !sheet_context) throw new Error('Failed to get 2d context')
  for (const { imageData, opacity = 1 } of layers) {
    sheet_context.putImageData(imageData, 0, 0)
    context.globalAlpha = opacity
    context.drawImage(sheet, 0, 0)
  }
  return context.getImageData(0, 0, width, height)
}

/**
 * @param {Array<{name: string, imageData: ImageData, opacity?: number}>} layers
 */
const map_layers_to_psd_children = layers =>
  layers.map(({ name, imageData, opacity = 1 }) => ({
    name,
    opacity,
    left: 0,
    top: 0,
    imageData
  }))

/** The base poster drawn on screen, as it is saved. */
const BASE_SVG = 'g[data-poster-base] > svg'

/**
 * A copy of the base, sized for the canvas, holding only the part `keep` selects.
 * @param {SVGSVGElement} base
 * @param {string} keep
 * @param {number} width
 * @param {number} height
 * @returns {SVGSVGElement}
 */
const base_clone = (base, keep, width, height) => {
  const clone = /** @type {SVGSVGElement} */ (base.cloneNode(true))
  size_clone_to_canvas(clone, width, height)
  clone
    .querySelectorAll(
      ':scope > g[itemprop="shadows"] > *, :scope > g[itemprop="layers"] > g'
    )
    .forEach(part => {
      if (!part.matches(keep)) part.remove()
    })
  return clone
}

/** @param {string} name */
const title = name => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * Shadow layers from the base: each shade alone, at full fill.
 * @param {SVGSVGElement} base
 * @param {number} width
 * @param {number} height
 */
const extract_base_core_layers = async (base, width, height) => {
  const layers = []
  for await (const name of [
    'background',
    'light',
    'regular',
    'medium',
    'bold'
  ]) {
    const keep = `[data-shade="${name}"]`
    if (!base.querySelector(`:scope > g[itemprop="shadows"] > ${keep}`))
      continue
    const clone = base_clone(base, keep, width, height)
    if (name !== 'background')
      clone.querySelector(keep)?.setAttribute('fill-opacity', '1')
    layers.push({
      name: title(name),
      imageData: await raster_svg_clone_to_image_data(clone, width, height),
      opacity: name === 'background' ? 1 : OPACITY_FOREGROUND_LAYER
    })
  }
  return layers
}

/**
 * Outline layers: each shown shade's shape, stroked as its outline on screen.
 * @param {SVGSVGElement} svg_element
 * @param {SVGSVGElement} base
 * @param {number} width
 * @param {number} height
 */
const extract_base_stroke_layers = async (svg_element, base, width, height) => {
  const layers = []
  for await (const name of stroke_layer_names) {
    const keep = `[data-shade="${name}"]`
    const shade = base.querySelector(`:scope > g[itemprop="shadows"] > ${keep}`)
    if (!shade) continue
    const outline = svg_element.querySelector(`[id="${shade.id}${OUTLINE}"]`)
    if (
      !outline ||
      parseFloat(outline.getAttribute('stroke-width') || '0') === 0 ||
      parseFloat(outline.getAttribute('stroke-opacity') || '0') === 0
    )
      continue
    const clone = base_clone(base, keep, width, height)
    const path = /** @type {Element} */ (clone.querySelector(keep))
    path.setAttribute('fill', 'none')
    path.removeAttribute('fill-opacity')
    path.removeAttribute('fill-rule')
    for (const attribute of ['stroke', 'stroke-width', 'stroke-dasharray']) {
      const value = outline.getAttribute(attribute)
      if (value !== null) path.setAttribute(attribute, value)
    }
    path.setAttribute('stroke-opacity', '1')
    layers.push({
      name: `${title(name)} Stroke`,
      imageData: await raster_svg_clone_to_image_data(clone, width, height),
      opacity: Number(STROKE_OPACITY)
    })
  }
  return layers
}

/**
 * Mosaic layers from the base: each layer alone, at full fill.
 * @param {SVGSVGElement} base
 * @param {number} width
 * @param {number} height
 */
const extract_base_cutout_layers = async (base, width, height) => {
  const layers = []
  for await (const name of CUTOUT_LAYER_NAMES) {
    const keep = `g[itemprop="${name}"]`
    if (!base.querySelector(`:scope > g[itemprop="layers"] > ${keep}`)) continue
    const clone = base_clone(base, keep, width, height)
    const group = /** @type {Element} */ (clone.querySelector(keep))
    group.setAttribute('opacity', '1')
    group
      .querySelectorAll('path')
      .forEach(path => path.setAttribute('fill-opacity', '1'))
    layers.push({
      name: title(name),
      imageData: await raster_svg_clone_to_image_data(clone, width, height),
      opacity: 0.5
    })
  }
  return layers
}

/**
 * Extract core layers (light, regular, medium, bold) from shadows symbol
 * @param {SVGSVGElement} svg_element - The SVG element
 * @param {Id} poster_id - Poster itemid
 * @param {number} width - Canvas width
 * @param {number} height - Canvas height
 * @returns {Promise<Array<{name: string, imageData: ImageData, opacity: number}>>}
 */
const extract_core_layers = async (svg_element, poster_id, width, height) => {
  const base = svg_element.querySelector(BASE_SVG)
  if (base)
    return extract_base_core_layers(
      /** @type {SVGSVGElement} */ (base),
      width,
      height
    )
  const layers = []
  const core_layer_names = ['background', 'light', 'regular', 'medium', 'bold']
  const shadow_layer_id = as_layer_id(poster_id, 'shadows')
  const shadow_fragment = as_fragment_id(shadow_layer_id)

  const svg_clone = clone_poster_svg_for_shadow_raster(
    svg_element,
    poster_id,
    width,
    height
  )

  for await (const layer_name of core_layer_names) {
    const layer_clone = /** @type {SVGSVGElement} */ (svg_clone.cloneNode(true))

    const use_shadow = layer_clone.querySelector(
      `use[href="${shadow_fragment}"]`
    )
    if (!use_shadow) continue

    const shadow_symbol = layer_clone.querySelector(
      `symbol[id="${as_query_id(shadow_layer_id)}"]`
    )
    if (!shadow_symbol) continue

    const layer_elements = shadow_symbol.querySelectorAll('[itemprop]')
    layer_elements.forEach(el => {
      const itemprop = el.getAttribute('itemprop')
      if (itemprop !== layer_name) {
        el.remove()
        return
      }
      el.setAttribute('stroke', 'none')
      el.removeAttribute('stroke-opacity')
      if (itemprop !== 'background') el.setAttribute('fill-opacity', '1')
    })

    const image_data = await raster_svg_clone_to_image_data(
      layer_clone,
      width,
      height
    )

    const layer_opacity =
      layer_name === 'background' ? 1 : OPACITY_FOREGROUND_LAYER
    layers.push({
      name: layer_name.charAt(0).toUpperCase() + layer_name.slice(1),
      imageData: image_data,
      opacity: layer_opacity
    })
  }

  return layers
}

/**
 * Extract stroke-only layers from shadows symbol (outline paths, no fill)
 * @param {SVGSVGElement} svg_element - The SVG element
 * @param {Id} poster_id - Poster itemid
 * @param {number} width - Canvas width
 * @param {number} height - Canvas height
 * @returns {Promise<Array<{name: string, imageData: ImageData, opacity: number}>>}
 */
const extract_stroke_layers = async (svg_element, poster_id, width, height) => {
  const base = svg_element.querySelector(BASE_SVG)
  if (base)
    return extract_base_stroke_layers(
      svg_element,
      /** @type {SVGSVGElement} */ (base),
      width,
      height
    )
  const layers = []
  const shadow_layer_id = as_layer_id(poster_id, 'shadows')
  const shadow_fragment = as_fragment_id(shadow_layer_id)

  const svg_clone = clone_poster_svg_for_shadow_raster(
    svg_element,
    poster_id,
    width,
    height
  )

  for await (const layer_name of stroke_layer_names) {
    const layer_clone = /** @type {SVGSVGElement} */ (svg_clone.cloneNode(true))

    const use_shadow = layer_clone.querySelector(
      `use[href="${shadow_fragment}"]`
    )
    if (!use_shadow) continue

    const shadow_symbol = layer_clone.querySelector(
      `symbol[id="${as_query_id(shadow_layer_id)}"]`
    )
    if (!shadow_symbol) continue

    const path = shadow_symbol.querySelector(`[itemprop="${layer_name}"]`)
    if (!path) continue
    if (
      path.getAttribute('stroke') === 'none' ||
      parseFloat(path.getAttribute('stroke-opacity') || '1') === 0
    )
      continue

    path.setAttribute('fill', 'none')
    path.removeAttribute('fill-opacity')
    path.removeAttribute('fill-rule')
    path.setAttribute('stroke-opacity', '1')

    const to_keep = new Set([path])
    ;[...shadow_symbol.children].forEach(child => {
      if (!to_keep.has(child)) child.remove()
    })

    const image_data = await raster_svg_clone_to_image_data(
      layer_clone,
      width,
      height
    )

    layers.push({
      name: `${layer_name.charAt(0).toUpperCase() + layer_name.slice(1)} Stroke`,
      imageData: image_data,
      opacity: 0.9
    })
  }

  return layers
}

/**
 * Extract cutout layers (sediment, sand, gravel, rocks, boulders)
 * @param {SVGSVGElement} svg_element - The SVG element
 * @param {Id} poster_id - Poster itemid
 * @param {number} width - Canvas width
 * @param {number} height - Canvas height
 * @returns {Promise<Array<{name: string, imageData: ImageData, opacity: number}>>}
 */
const extract_cutout_layers = async (svg_element, poster_id, width, height) => {
  const base = svg_element.querySelector(BASE_SVG)
  if (base)
    return extract_base_cutout_layers(
      /** @type {SVGSVGElement} */ (base),
      width,
      height
    )
  const layers = []

  const svg_clone = clone_poster_svg_for_cutout_raster(
    svg_element,
    poster_id,
    width,
    height
  )

  for await (const layer_name of CUTOUT_LAYER_NAMES) {
    const layer_id = as_layer_id(poster_id, layer_name)
    const layer_fragment = as_fragment_id(layer_id)

    const use_element = svg_clone.querySelector(`use[href="${layer_fragment}"]`)
    if (!use_element) continue

    const layer_clone = /** @type {SVGSVGElement} */ (svg_clone.cloneNode(true))
    const all_uses = layer_clone.querySelectorAll('use')
    all_uses.forEach(use => {
      const href = use.getAttribute('href')
      if (href !== layer_fragment) use.remove()
      else use.setAttribute('style', 'opacity: 1')
    })
    const cutout_symbol = layer_clone.querySelector(
      `symbol[id="${as_query_id(layer_id)}"]`
    )
    if (cutout_symbol)
      cutout_symbol.querySelectorAll('path').forEach(p => {
        p.setAttribute('fill-opacity', '1')
      })

    const image_data = await raster_svg_clone_to_image_data(
      layer_clone,
      width,
      height
    )

    layers.push({
      name: layer_name.charAt(0).toUpperCase() + layer_name.slice(1),
      imageData: image_data,
      opacity: 0.5
    })
  }

  return layers
}

/**
 * Render SVG layers to PSD file
 * @param {SVGSVGElement} svg_element - The SVG element with poster
 * @param {Id} poster_id - Poster itemid
 * @param {number} [target_width] - Target width in pixels (defaults to 4K: 3840)
 * @returns {Promise<Uint8Array>} PSD file as Uint8Array
 */
export const render_svg_layers_to_psd = async (
  svg_element,
  poster_id,
  target_width
) => {
  const effective_width = target_width || get_target_width()
  const { width, height } = poster_raster_dimensions(
    svg_element,
    effective_width
  )

  const core_layers = await extract_core_layers(
    svg_element,
    poster_id,
    width,
    height
  )

  const cutout_layers = await extract_cutout_layers(
    svg_element,
    poster_id,
    width,
    height
  )

  const stroke_layers = await extract_stroke_layers(
    svg_element,
    poster_id,
    width,
    height
  )

  if (
    core_layers.length === 0 &&
    cutout_layers.length === 0 &&
    stroke_layers.length === 0
  ) {
    console.error('[PSD Generation] No layers found to export')
    throw new Error('No layers found to export')
  }

  const shadow_group = {
    name: 'Shadows',
    children: map_layers_to_psd_children(core_layers)
  }

  const stroke_group = {
    name: 'Stroke',
    children: map_layers_to_psd_children(stroke_layers)
  }

  const cutout_group = {
    name: 'Mosaic',
    children: map_layers_to_psd_children(cutout_layers)
  }

  const groups = [shadow_group]
  if (stroke_layers.length > 0) groups.push(stroke_group)
  groups.push(cutout_group)

  const psd = {
    width,
    height,
    imageData: composite_image_data(
      groups.flatMap(group => group.children),
      width,
      height
    ),
    children: groups
  }

  /** @type {ArrayBuffer} */
  const buffer = write_psd(psd, { generateThumbnail: true })

  const uint8_array = new Uint8Array(buffer)

  return uint8_array
}

/**
 * Extract all layers (core + cutout) for export
 * @param {SVGSVGElement} svg_element - The SVG element with poster
 * @param {Id} poster_id - Poster itemid
 * @param {number} [target_width] - Target width in pixels (defaults to 4K: 3840)
 * @returns {Promise<Array<{name: string, imageData: ImageData, opacity: number}>>}
 */
export const extract_all_layers = async (
  svg_element,
  poster_id,
  target_width = FOUR_K_WIDTH
) => {
  const { width, height } = poster_raster_dimensions(svg_element, target_width)

  const core_layers = await extract_core_layers(
    svg_element,
    poster_id,
    width,
    height
  )

  const cutout_layers = await extract_cutout_layers(
    svg_element,
    poster_id,
    width,
    height
  )

  return [...core_layers, ...cutout_layers]
}
