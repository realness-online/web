/** @fileoverview The base poster on screen: the base renderer's SVG, drawn as it is saved, with effects in their own SVG on top. */

/** @typedef {import('@/types').Id} Id */

import { inject, shallowRef as shallow_ref, watch } from 'vue'
import { stored_poster_base } from '@/utils/export-poster'
import { geology_layers } from '@/use/poster'

/** @type {Map<string, Promise<string>>} */
const reading = new Map()

/**
 * @param {Id} itemid
 * @returns {Promise<string>}
 */
const read_base = itemid => {
  const pending = reading.get(itemid)
  if (pending) return pending
  const read = stored_poster_base(itemid).finally(() => reading.delete(itemid))
  reading.set(itemid, read)
  return read
}

/** @type {Map<string, Promise<string>>} */
const images = new Map()

/**
 * The base poster as an image URL: a still picture of the saved poster, with
 * no outlines, edges, or motion, and ids that cannot meet the page's.
 * @param {Id} itemid
 * @returns {Promise<string>}
 */
export const base_image = itemid => {
  const cached = images.get(itemid)
  if (cached) return cached
  const image = read_base(itemid).then(
    svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  )
  image.catch(() => images.delete(itemid))
  images.set(itemid, image)
  return image
}

/**
 * @typedef {{ shade: string, id: string, d: string, mask: string | null }} Base_Shade
 * @typedef {{ svg: string, layers: string[], shades: Base_Shade[], shadows_transform: string | null }} Base_Parts
 */

/**
 * The base renderer's SVG, with what the effects on top need to know of it:
 * the geology layers it draws and the shade paths outlines follow.
 * @param {string} svg the base renderer's SVG
 * @returns {Base_Parts}
 */
export const base_parts = svg => {
  const root = new DOMParser().parseFromString(
    svg,
    'image/svg+xml'
  ).documentElement
  const layers = [
    ...root.querySelectorAll(':scope > g[itemprop="layers"] > g[itemprop]')
  ]
    .map(child => child.getAttribute('itemprop') ?? '')
    .filter(layer => geology_layers.includes(layer))
  const shadows = root.querySelector(':scope > g[itemprop="shadows"]')
  const shades = [
    ...(shadows?.querySelectorAll(':scope > path[data-shade]') ?? [])
  ].map(path => ({
    shade: path.getAttribute('data-shade') ?? '',
    id: path.getAttribute('id') ?? '',
    d: path.getAttribute('d') ?? '',
    mask: path.getAttribute('mask')
  }))
  return {
    svg,
    layers,
    shades,
    shadows_transform: shadows?.getAttribute('transform') ?? null
  }
}

/**
 * The base poster for one itemid, when the page draws posters from their base.
 * `on` is false where no page asked for it; `failed` is true when the stored
 * files could not make a base, and the poster draws the old way.
 * @param {() => string | undefined} itemid
 */
export const use_base_poster = itemid => {
  const on = inject('base-poster', false)
  /** @type {import('vue').ShallowRef<Base_Parts | null>} */
  const base = shallow_ref(null)
  const failed = shallow_ref(false)
  if (!on) return { on, base, failed }
  let token = 0
  watch(
    itemid,
    async id => {
      const mine = ++token
      base.value = null
      failed.value = false
      if (!id) return
      try {
        const parts = base_parts(await read_base(/** @type {Id} */ (id)))
        if (mine === token) base.value = parts
      } catch (error) {
        console.warn('[base-poster] drawing the old way', id, error)
        if (mine === token) failed.value = true
      }
    },
    { immediate: true }
  )
  return { on, base, failed }
}
