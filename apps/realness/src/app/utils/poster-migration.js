/** @fileoverview j2: where each stored poster would land in its person's vault. Reads only. */

/** @typedef {import('@/types').Id} Id */

import { thoughts_for_author } from '@/utils/thoughts'
import {
  thought_folder_path,
  poster_file_name
} from '@/utils/folder-sync-paths'
import { GEOLOGY_DATE } from '@/utils/geology'
import { geology_layers } from '@/use/poster'
import {
  cutout_flags_from_html,
  is_split_poster_html,
  layer_html_has_content
} from '@/utils/poster-format'
import { poster_base_from_html } from '@/utils/poster-base'

const CONCURRENCY = 16
const LAYERS = ['shadows', ...geology_layers]
const POSTER_FILE = /^(?:(\d+)\/)?(\d+)\.html(?:\.gz)?$/
const LAYER_FILE = /^(?:(\d+)\/)?(\d+)-([a-z]+)\.html(?:\.gz)?$/
const STATEMENT =
  /itemid="(\/\+\d+\/statements\/\d+)"[^>]*>\s*<p itemprop="statement">([\s\S]*?)<\/p>/g
const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  nbsp: ' '
}

/**
 * @param {string} text
 * @returns {string}
 */
const as_text = text =>
  text
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => ENTITIES[name])

/**
 * Statement rows from one stored statements page.
 * @param {string} html
 * @returns {{ id: string, statement: string }[]}
 */
export const statements_in = html =>
  [...html.matchAll(STATEMENT)].map(([, id, text]) => ({
    id,
    statement: as_text(text)
  }))

/**
 * @template T, R
 * @param {T[]} list
 * @param {(item: T) => Promise<R>} work
 * @returns {Promise<R[]>}
 */
export const pool = async (list, work) => {
  const out = Array.from({ length: list.length })
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const at = next++
      // eslint-disable-next-line no-await-in-loop -- each worker takes the next item when its last is done
      out[at] = await work(list[at])
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return out
}

/**
 * @param {{ get: Function }} storage
 * @param {string} key
 * @returns {Promise<string>}
 */
const read = async (storage, key) => {
  const file = await storage.get(key)
  return file ? String(file.body) : ''
}

/**
 * The layers a stored poster names, by its own markup.
 * @param {string} html
 * @param {Id} itemid
 * @returns {string[]}
 */
const layers_named = (html, itemid) => [
  ...(is_split_poster_html(html) ? ['shadows'] : []),
  ...Object.keys(cutout_flags_from_html(html, itemid))
]

/**
 * @typedef {{
 *   person: string
 *   itemid: Id
 *   source: string
 *   path: string | null
 *   status: 'new' | 'present' | 'clash' | 'no-thought'
 *   missing: string[]
 *   empty: string[]
 *   layers: Record<string, string>
 * }} Poster_Plan
 */

/**
 * Plan one person's posters: their vault path and what the copy finds.
 * @param {{ get: Function, walk_meta: Function }} storage
 * @param {string} person `+A`
 * @returns {Promise<{ posters: Poster_Plan[], orphans: string[], unknown: string[] }>}
 */
export const plan_person = async (storage, person) => {
  const root = `people/${person}`
  const [stored, statement_files, vault] = await Promise.all([
    storage.walk_meta(`${root}/posters/`),
    storage.walk_meta(`${root}/statements/`),
    storage.walk_meta(`${root}/vault/Thoughts/`)
  ])

  /** @type {Map<string, string>} */
  const posters = new Map()
  /** @type {Map<string, string>} */
  const layers = new Map()
  const unknown = []
  for (const name of Object.keys(stored)) {
    if (name.split('/').pop()?.startsWith('.')) continue
    const poster = name.match(POSTER_FILE)
    const layer = name.match(LAYER_FILE)
    if (poster) posters.set(poster[2], name)
    else if (layer && LAYERS.includes(layer[3]))
      layers.set(`${layer[2]}-${layer[3]}`, name)
    else unknown.push(name)
  }

  const orphans = [...layers.keys()]
    .filter(key => !posters.has(key.split('-')[0]))
    .map(key => /** @type {string} */ (layers.get(key)))

  const pages = await pool(Object.keys(statement_files), name =>
    read(storage, `${root}/statements/${name}`)
  )
  const statements = pages.flatMap(statements_in)

  const ids = [...posters.keys()].map(created => ({
    id: `/${person}/posters/${created}`
  }))
  /** @type {Map<string, string>} */
  const folder_of = new Map()
  for (const thought of thoughts_for_author(
    /** @type {import('@/types').Item[]} */ (
      /** @type {unknown} */ ([...ids, ...statements])
    )
  ))
    for (const poster of thought.posters)
      folder_of.set(poster.id, thought_folder_path(thought))

  const present = new Set(
    Object.keys(vault).map(name => `Thoughts/${name.replace(/\.gz$/, '')}`)
  )
  /** @type {Map<string, number>} */
  const taken = new Map()

  const plans = await pool([...posters.entries()], async ([created, name]) => {
    const itemid = /** @type {Id} */ (`/${person}/posters/${created}`)
    const source = `${root}/posters/${name}`
    const folder = folder_of.get(itemid)
    const path = folder
      ? `Thoughts/${folder}/${poster_file_name(itemid)}`
      : null
    /** @type {string[]} */
    const missing = []
    /** @type {string[]} */
    const empty = []
    if (Number(created) > GEOLOGY_DATE) {
      const html = await read(storage, source)
      const named = layers_named(html, itemid)
      const bodies = await Promise.all(
        named.map(layer => {
          const file = layers.get(`${created}-${layer}`)
          return file ? read(storage, `${root}/posters/${file}`) : null
        })
      )
      named.forEach((layer, at) => {
        if (bodies[at] === null) missing.push(layer)
        else if (!layer_html_has_content(bodies[at])) empty.push(layer)
      })
    }
    if (path) taken.set(path, (taken.get(path) ?? 0) + 1)
    /** @type {Record<string, string>} */
    const layer_sources = {}
    for (const layer of LAYERS) {
      const file = layers.get(`${created}-${layer}`)
      if (file) layer_sources[layer] = `${root}/posters/${file}`
    }
    return {
      person,
      itemid,
      source,
      path,
      missing,
      empty,
      layers: layer_sources
    }
  })

  /** @param {string | null} path */
  const status_of = path => {
    if (!path) return 'no-thought'
    if (present.has(path)) return 'present'
    if (/** @type {number} */ (taken.get(path)) > 1) return 'clash'
    return 'new'
  }

  return {
    posters: plans.map(plan => ({ ...plan, status: status_of(plan.path) })),
    orphans,
    unknown
  }
}

/**
 * The vault file for one planned poster: the base SVG from its stored files,
 * as the app's folder sync writes it.
 * @param {{ get: Function }} storage
 * @param {Poster_Plan} poster
 * @returns {Promise<string>}
 */
export const poster_file = async (storage, poster) => {
  const html = await read(storage, poster.source)
  if (!html) throw new Error(`${poster.source} is empty`)
  if (!is_split_poster_html(html))
    return `${poster_base_from_html(poster.itemid, { poster: html })}\n`
  /** @param {string} layer */
  const layer_html = layer =>
    poster.layers[layer] ? read(storage, poster.layers[layer]) : null
  const [shadows, ...bodies] = await Promise.all(LAYERS.map(layer_html))
  const base = poster_base_from_html(poster.itemid, {
    poster: html,
    shadows,
    layers: Object.fromEntries(
      geology_layers.map((layer, at) => [layer, bodies[at]])
    )
  })
  return `${base}\n`
}

/**
 * Everyone in the store.
 * @param {{ list: Function }} storage
 * @returns {Promise<string[]>}
 */
export const people = async storage => {
  const { folders } = await storage.list('people/')
  return folders.filter(person => /^\+\d+$/.test(person))
}
