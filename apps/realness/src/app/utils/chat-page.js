import { get_item } from '@/utils/item'
import { as_created_at } from '@/utils/itemid'
import { upload } from '@/utils/serverless'
import {
  build_download_svg,
  wait_for_poster_export_ready
} from '@/utils/export-poster'
import {
  poster_file_name,
  thought_folder_path
} from '@/utils/folder-sync-paths'

/** An answer must fit one chat command line. */
const ANSWER_LIMIT = 12_000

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

const save_poster = async (svg, folder) => {
  const itemid = svg.getAttribute('itemid')
  await wait_for_poster_export_ready(svg, itemid)
  const text = new XMLSerializer().serializeToString(build_download_svg(svg))
  const path = `${folder}/${poster_file_name(itemid)}`
  await upload(path, new Blob([text], { type: 'image/svg+xml' }), {})
  return path
}

/**
 * Copies an item into the vault as the page shows it: a thought's posters as
 * download SVGs in its thought folder, any other item as its HTML.
 * @param {string} itemid
 * @param {string} me
 */
const save_page_item = async (itemid, me) => {
  const element = element_of(itemid)
  if (!element) throw new Error(`${itemid} is not on the page`)
  const vault = `people${me}/vault/Thoughts`
  if (element.getAttribute('itemtype') === '/thoughts') {
    const folder = `${vault}/${thought_folder(thought_of(element))}`
    const posters = [
      ...element.querySelectorAll('svg[itemtype$="/posters"][itemid]')
    ]
    return {
      saved: await Promise.all(posters.map(svg => save_poster(svg, folder)))
    }
  }
  if (element.matches('svg[itemtype$="/posters"]'))
    return { saved: [await save_poster(element, vault)] }
  const path = `${vault}/${itemid.split('/').filter(Boolean).join('-')}.html`
  await upload(path, element.outerHTML, {})
  return { saved: [path] }
}

/**
 * Explorer's `page` tool: the same reads and saves, called in this tab.
 * @param {() => string} me
 */
export const page_tool = me => ({
  name: 'page',
  description:
    "Read or save items on the Realness page the person has open. read returns the item as its microdata fields; for a thought, its posters and statements. save copies the item into the person's vault as the page shows it, posters as SVG, and returns the vault paths.",
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['read', 'save'] },
      itemid: {
        type: 'string',
        description: 'The itemid, as in page context: /+person/thoughts/<start>'
      }
    },
    required: ['action', 'itemid']
  },
  async execute({ action, itemid }) {
    const result =
      action === 'save'
        ? await save_page_item(itemid, me())
        : read_page_item(itemid)
    return { output: [{ type: 'text', text: JSON.stringify(result) }] }
  }
})

/**
 * The page's answer to chat: `{ id, result }` or `{ id, error }`, as one line.
 * @param {{ id: string, action: string, itemid: string }} request
 * @param {string} me
 */
export const answer_page_request = async (request, me) => {
  try {
    const result =
      request.action === 'save'
        ? await save_page_item(request.itemid, me)
        : read_page_item(request.itemid)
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
