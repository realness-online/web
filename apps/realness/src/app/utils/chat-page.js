/* eslint-disable no-await-in-loop -- posters save one at a time, each signals working */
import { get_item } from '@/utils/item'
import { as_created_at } from '@/utils/itemid'
import { upload } from '@/utils/serverless'
import {
  build_download_svg,
  revalidate_poster_files,
  wait_for_poster_export_ready
} from '@/utils/export-poster'
import { thought_folder_path } from '@/utils/folder-sync-paths'
import { mount_poster, poster_container } from '@/utils/poster-render'

/** An answer must fit one chat command line. */
const ANSWER_LIMIT = 12_000

/** Matches one query returns unless it asks for fewer. */
const QUERY_LIMIT = 20

const page = () =>
  document.querySelector('section[aria-label="Current page"]') ?? document

const element_of = itemid => page().querySelector(`[itemid="${itemid}"]`)

const plain = value => {
  if (value instanceof Element) return `<${value.tagName.toLowerCase()}>`
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, plain(inner)])
    )
  return value
}

/** A thought as its parts: the posters and statements inside it. */
const thought_of = element => ({
  id: element.getAttribute('itemid'),
  type: 'thoughts',
  posters: [
    ...new Set(
      [...element.querySelectorAll('[itemtype$="/posters"][itemid]')].map(
        poster => poster.getAttribute('itemid')
      )
    )
  ],
  statements: [...element.querySelectorAll('[itemprop="statement"]')].map(
    statement => ({
      id: statement.closest('[itemid]')?.getAttribute('itemid'),
      statement: statement.textContent?.trim() ?? ''
    })
  )
})

/** @param {string} itemid */
const read_page_item = itemid => {
  const element = element_of(itemid)
  if (!element) throw new Error(`${itemid} is not on the page`)
  if (element.getAttribute('itemtype') === '/thoughts')
    return thought_of(element)
  return plain(
    get_item(
      /** @type {any} */ (element.parentElement ?? page()),
      /** @type {any} */ (itemid)
    )
  )
}

const thought_folder = thought =>
  thought_folder_path({
    author_id: /** @type {any} */ (''),
    started_at: as_created_at(thought.id) ?? 0,
    posters: [],
    statements: thought.statements
  })

/**
 * The poster drawn off-screen from its own files, as folder sync draws it, so
 * the copy holds every layer whatever the page has loaded.
 * @param {import('@/types').Id} itemid
 */
const poster_svg = async itemid => {
  await revalidate_poster_files(itemid)
  const container = poster_container()
  const run = { cancelled: false, on_cancel: new Set() }
  const figure = (await import('@/components/posters/as-figure.vue')).default
  try {
    const { svg, unmount } = await mount_poster(itemid, figure, container, run)
    try {
      await wait_for_poster_export_ready(svg, itemid)
      return new XMLSerializer().serializeToString(build_download_svg(svg))
    } finally {
      unmount()
    }
  } finally {
    container.remove()
  }
}

const save_poster = async (svg, folder, working) => {
  const itemid = svg.getAttribute('itemid')
  working()
  const text = await poster_svg(itemid)
  const path = `${folder}/${itemid.split('/').at(-1)}.svg`
  await upload(path, new Blob([text], { type: 'image/svg+xml' }), {})
  return path
}

/**
 * Copies an item into the vault: a thought's posters, each drawn whole, as
 * download SVGs in its thought folder, any other item as its HTML.
 * @param {string} itemid
 * @param {string} me
 * @param {() => void} [working] called as each poster starts, so the asker waits
 */
const save_page_item = async (itemid, me, working = () => {}) => {
  const element = element_of(itemid)
  if (!element) throw new Error(`${itemid} is not on the page`)
  const vault = `people${me}/vault/Thoughts`
  if (element.getAttribute('itemtype') === '/thoughts') {
    const folder = `${vault}/${thought_folder(thought_of(element))}`
    const posters = [
      ...element.querySelectorAll('svg[itemtype$="/posters"][itemid]')
    ]
    const saved = []
    for (const svg of posters)
      saved.push(await save_poster(svg, folder, working))
    return { saved }
  }
  if (element.matches('svg[itemtype$="/posters"]'))
    return { saved: [await save_poster(element, vault, working)] }
  const path = `${vault}/${itemid.split('/').filter(Boolean).join('-')}.html`
  await upload(path, element.outerHTML, {})
  return { saved: [path] }
}

/** How much of one match's text a query returns. */
const MATCH_TEXT = 200

/**
 * What one element on the page is, as a query answers it: its itemid, type,
 * label, and the start of its text.
 * @param {Element} element
 */
const match_of = element => {
  const itemid = element.getAttribute('itemid')
  const type = element.getAttribute('itemtype')
  const label = element.getAttribute('aria-label')
  const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
  return {
    ...(itemid ? { id: itemid } : {}),
    ...(type ? { type } : {}),
    ...(label ? { label } : {}),
    ...(text ? { text: text.slice(0, MATCH_TEXT) } : {})
  }
}

/**
 * The page's answer to a selector: what matches, in reading order, capped.
 * @param {string | undefined} selector
 * @param {number} limit
 */
const query_page = (selector, limit) => {
  const found = selector
    ? [...page().querySelectorAll(selector)]
    : [...page().querySelectorAll('[itemscope][itemtype][itemid]')]
  const shown = found.filter(
    element => !element.closest('form, [contenteditable]')
  )
  return {
    matches: shown.slice(0, limit).map(match_of),
    total: shown.length
  }
}

/**
 * Explorer's `page` tool: the same reads and saves, called in this tab.
 * @param {() => string} me
 */
export const page_tool = me => ({
  name: 'page',
  description:
    "Work with the Realness page the person has open. query lists what matches a CSS selector, with each match's itemid, type, label, and the start of its text; no selector lists every item on the page. read returns one item as its microdata fields; for a thought, its posters and statements. save copies the item into the person's vault, each poster whole as SVG, and returns the vault paths.",
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['query', 'read', 'save'] },
      selector: {
        type: 'string',
        description:
          'For query: a CSS selector, as in [itemtype$="/thoughts"] or article[aria-label]'
      },
      limit: {
        type: 'number',
        description: 'For query: how many matches to return, 20 at most'
      },
      itemid: {
        type: 'string',
        description: 'For read and save: /+person/thoughts/<start>'
      }
    },
    required: ['action']
  },
  async execute({ action, selector, limit = QUERY_LIMIT, itemid }) {
    const result = await run_page_action(
      { action, selector, limit, itemid },
      me()
    )
    return { output: [{ type: 'text', text: JSON.stringify(result) }] }
  }
})

/**
 * Runs one page action: query, save, or read.
 * @param {{ action: string, itemid?: any, selector?: any, limit?: number }} request
 * @param {string} me
 * @param {() => void} [working]
 */
const run_page_action = (request, me, working) => {
  if (request.action === 'query')
    return query_page(
      request.selector,
      Math.min(request.limit ?? QUERY_LIMIT, QUERY_LIMIT)
    )
  if (request.action === 'save')
    return save_page_item(request.itemid, me, working)
  return read_page_item(request.itemid)
}

/**
 * The page's answer to chat: `{ id, result }` or `{ id, error }`, as one line.
 * @param {{ id: string, action: string, itemid?: string, selector?: string, limit?: number }} request
 * @param {string} me
 * @param {(line: string) => void} [send] sends `{ id, working }` while a save runs
 */
export const answer_page_request = async (request, me, send = () => {}) => {
  try {
    const result = await run_page_action(request, me, () =>
      send(JSON.stringify({ id: request.id, working: true }))
    )
    const answer = JSON.stringify({ id: request.id, result })
    if (answer.length <= ANSWER_LIMIT) return answer
    return JSON.stringify({
      id: request.id,
      error: 'The item is too large to read; save it instead'
    })
  } catch (error) {
    return JSON.stringify({
      id: request.id,
      error:
        error instanceof Error ? error.message : 'The page could not answer'
    })
  }
}
