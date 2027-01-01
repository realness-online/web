/* eslint-disable no-await-in-loop -- posters save one at a time, each signals working */
import { get_item } from '@/utils/item'
import { as_created_at, as_type } from '@/utils/itemid'
import { upload } from '@/utils/serverless'
import {
  build_download_svg,
  revalidate_poster_files,
  wait_for_poster_export_ready
} from '@/utils/export-poster'
import { thought_folder_path } from '@/utils/folder-sync-paths'
import { mount_poster, poster_container } from '@/utils/poster-render'
import { PERSON } from '@/utils/chat-context'

/** An answer must fit one chat command line. */
const ANSWER_LIMIT = 12_000

/** Matches one query returns unless it asks for fewer. */
const QUERY_LIMIT = 20

const CODE_LIMIT = 150

const THOUGHT = 'https://schema.org/CreativeWork'

/** @type {Map<string, Promise<string[]>>} */
const chunk_sources = new Map()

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
      [...element.querySelectorAll('[itemtype$="/VisualArtwork"][itemid]')].map(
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
  if (element.getAttribute('itemtype') === THOUGHT) return thought_of(element)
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

const save_poster = async (itemid, folder, working) => {
  working()
  const text = await poster_svg(itemid)
  const path = `${folder}/${itemid.split('/').at(-1)}.svg`
  await upload(path, new Blob([text], { type: 'image/svg+xml' }), {})
  return path
}

/** A folder inside the vault: no root, no climbing out. */
const inside_vault = folder =>
  !folder.startsWith('/') && !folder.split('/').includes('..')

/**
 * Copies an item into the vault: a poster by its itemid from any page, a
 * thought's posters, each drawn whole, as download SVGs, any other item as its
 * HTML. A named folder takes the files; otherwise they sit under Thoughts.
 * @param {{ itemid?: string, folder?: string }} request
 * @param {string} me
 * @param {() => void} [working] called as each poster starts, so the asker waits
 */
const save_page_item = async (
  { itemid = '', folder },
  me,
  working = () => {}
) => {
  if (!PERSON.test(me)) throw new Error('Sign in before saving')
  if (folder && !inside_vault(folder))
    throw new Error(`${folder} is not a folder in the vault`)
  const vault = `people${me}/vault/${folder || 'Thoughts'}`
  if (as_type(itemid) === 'posters')
    return { saved: [await save_poster(itemid, vault, working)] }
  const element = element_of(itemid)
  if (!element) throw new Error(`${itemid} is not on the page`)
  if (element.getAttribute('itemtype') === THOUGHT) {
    const into = folder
      ? vault
      : `${vault}/${thought_folder(thought_of(element))}`
    const posters = [
      ...element.querySelectorAll('svg[itemtype$="/VisualArtwork"][itemid]')
    ]
    const saved = []
    for (const svg of posters)
      saved.push(await save_poster(svg.getAttribute('itemid'), into, working))
    return { saved }
  }
  const path = `${vault}/${itemid.split('/').filter(Boolean).join('-')}.html`
  await upload(path, element.outerHTML, {})
  return { saved: [path] }
}

/**
 * The signed-in person's thoughts, newest first, as the app keeps them: read
 * and grouped by folder sync's own gathering, whatever the page shows.
 * @param {string} me
 * @param {number} limit
 */
const my_thoughts = async (me, limit) => {
  if (!PERSON.test(me)) throw new Error('Sign in to list thoughts')
  const { gather_thoughts } = await import('@/use/sync-folder')
  const thoughts = await gather_thoughts(/** @type {any} */ (me))
  return {
    thoughts: thoughts
      .toSorted((a, b) => b.started_at - a.started_at)
      .slice(0, limit)
      .map(thought => ({
        id: `${thought.author_id}/thoughts/${thought.started_at}`,
        started: new Date(thought.started_at).toISOString(),
        posters: thought.posters.map(poster => poster.id),
        statements: thought.statements.map(row => row.statement ?? '')
      })),
    total: thoughts.length
  }
}

/**
 * Remove one of the person's own statements by itemid.
 * @param {string | undefined} itemid
 * @param {string} me
 */
const remove_mine = async (itemid, me) => {
  if (!itemid?.startsWith(`${me}/statements/`))
    throw new Error('remove takes one of your own statements by itemid')
  const { remove_statement } = await import('@/use/statements')
  const removed = await remove_statement(/** @type {any} */ (itemid))
  if (!removed) throw new Error(`${itemid} is not on your current page`)
  return { removed: itemid }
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
 * Chat's `items` tool: the same reads and saves, called in this tab.
 * @param {() => string} me
 */
export const page_tool = me => ({
  name: 'items',
  description:
    "Reach the person's Realness items, on the page or off it. thoughts lists the signed-in person's own thoughts, newest first, each with its itemid, start time, statements, and poster itemids, read from the app's store whatever the page shows. query lists what matches a CSS selector, with each match's itemid, type, label, and the start of its text; no selector lists every item on the page. read returns one item as its microdata fields; for a thought, its posters and statements. save copies the item into the person's vault, each poster whole as SVG, and returns the vault paths; a poster saves by its itemid from any page, and folder names where in the vault the files go, as in Projects/<plan>, so a plan can show them beside it. remove deletes one of the person's own statements by its itemid, as read returns it; it acts at once, here in this tab. code lists the app's source files this page runs, as paths under apps/realness on the computer; selector keeps paths that contain it, as in vault or poster. Read one there to learn how the page works.",
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['thoughts', 'query', 'read', 'save', 'code', 'remove']
      },
      selector: {
        type: 'string',
        description:
          'For query: a CSS selector, as in [itemtype$="/CreativeWork"] or article[aria-label]. For code: a word the path contains'
      },
      limit: {
        type: 'number',
        description: 'For thoughts and query: how many to return, 20 at most'
      },
      itemid: {
        type: 'string',
        description:
          'For read and save: /+person/thoughts/<start> or /+person/posters/<created>. For remove: /+person/statements/<created>'
      },
      folder: {
        type: 'string',
        description:
          'For save: a folder inside the vault, as in Projects/<plan>; Thoughts when left out'
      }
    },
    required: ['action']
  },
  async execute({ action, selector, limit = QUERY_LIMIT, itemid, folder }) {
    const result = await run_page_action(
      { action, selector, limit, itemid, folder },
      me()
    )
    return { output: [{ type: 'text', text: JSON.stringify(result) }] }
  }
})

/**
 * A source path as the app names it, from `src/app/`.
 * @param {string} path
 */
const app_path = path => /src\/app\/[^?#]*/.exec(path)?.[0] ?? null

/**
 * The app's source files this page has run: from each chunk's source map
 * when built, from each loaded module when served for development.
 * @param {string} [match] keeps paths that contain it
 */
const page_code = async match => {
  const loaded = performance
    .getEntriesByType('resource')
    .map(entry => entry.name)
    .filter(name => name.startsWith(location.origin))
  /** @type {Set<string>} */
  const files = new Set()
  for (const name of loaded) {
    const path = app_path(name)
    if (path) files.add(path)
  }
  const chunks = loaded.filter(name => /\/assets\/[^/]+\.js$/.test(name))
  for (const chunk of chunks)
    if (!chunk_sources.has(chunk))
      chunk_sources.set(
        chunk,
        fetch(`${chunk}.map`)
          .then(response => (response.ok ? response.json() : { sources: [] }))
          .then(map => map.sources ?? [])
          .catch(() => [])
      )
  const maps = await Promise.all(
    chunks.map(chunk => chunk_sources.get(chunk) ?? [])
  )
  for (const sources of maps)
    for (const source of sources) {
      const path = app_path(source)
      if (path) files.add(path)
    }
  const wanted = String(match ?? '').toLowerCase()
  const found = [...files]
    .filter(path => path.toLowerCase().includes(wanted))
    .sort()
  return {
    root: 'apps/realness',
    files: found.slice(0, CODE_LIMIT),
    total: found.length
  }
}

/**
 * Runs one page action: thoughts, query, save, code, or read.
 * @param {{ action: string, itemid?: any, selector?: any, limit?: number, folder?: string }} request
 * @param {string} me
 * @param {() => void} [working]
 */
const run_page_action = (request, me, working) => {
  const limit = Math.min(request.limit ?? QUERY_LIMIT, QUERY_LIMIT)
  if (request.action === 'thoughts') return my_thoughts(me, limit)
  if (request.action === 'query') return query_page(request.selector, limit)
  if (request.action === 'save') return save_page_item(request, me, working)
  if (request.action === 'code') return page_code(request.selector)
  if (request.action === 'remove') return remove_mine(request.itemid, me)
  return read_page_item(request.itemid)
}

/**
 * The page's answer to chat: `{ id, result }` or `{ id, error }`, as one line.
 * @param {{ id: string, action: string, itemid?: string, selector?: string, limit?: number, folder?: string }} request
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
