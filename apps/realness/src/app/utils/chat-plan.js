/**
 * a4: what chat writes reaches the person's Vault page. A markdown file in
 * their vault goes up to their cloud vault, signed in as them, after every
 * write or edit; a new plan then opens. The rest waits in quarantine.
 */
import {
  CHAT_ACTOR,
  CHAT_HEADER,
  goes_straight,
  vault_place
} from '#root/src/sync/straight-through.js'

/** The event a plan write sends to the page. */
export const PLAN_MADE = 'realness-plan-made'

/** a5: the event a file chat wrote sends when it waits in quarantine. */
export const FILE_WAITING = 'realness-file-waiting'

const PLAN_FILE = /^Projects\/(?:[^/]+\.md|(?:[^/]+\/)+index\.md)$/
const ARCHIVED_PLAN = /^Archive\/Projects\/(?:[^/]+\.md|(?:[^/]+\/)+index\.md)$/
const ITEMID = /^itemid:\s*["']?([^"'\n]+?)["']?\s*$/m
const FRONT = /^---\n([\s\S]*?)\n---/

/**
 * Where a plan file sits inside the vault, as `Projects/a.md`; null for any
 * other file.
 * @param {string} [path]
 * @returns {string | null}
 */
export const plan_place = path => {
  const place = vault_place(path)
  return place && PLAN_FILE.test(place) ? place : null
}

/**
 * The itemid of the plan a write made, or null when it wrote no plan.
 * @param {{ path?: string, content?: string }} params
 * @returns {string | null}
 */
export const made_plan = ({ path = '', content = '' } = {}) => {
  if (!plan_place(path)) return null
  return ITEMID.exec(FRONT.exec(content)?.[1] ?? '')?.[1] ?? null
}

/** @param {string | Uint8Array} content */
const text_of = content =>
  typeof content === 'string' ? content : new TextDecoder().decode(content)

/** @param {string | Uint8Array} content */
const size_of = content =>
  typeof content === 'string'
    ? new TextEncoder().encode(content).length
    : content.length

/**
 * Send one file chat wrote in the vault to the person's cloud vault. The sync
 * server lets markdown through and holds the rest in quarantine. An archived
 * plan is a move: the turn's return sends its new path and old delete together.
 * @param {{ path?: string, content?: string | Uint8Array }} params
 * @param {{ owner?: string, store?: { upload: Function } | null }} where
 * @returns {Promise<{ cloud: string, waiting: boolean } | null>} where it went, or null when nothing went up
 */
export const keep_vault_file = async (
  { path, content = '' },
  { owner, store }
) => {
  const place = vault_place(path)
  if (!owner || !store || !place) return null
  if (ARCHIVED_PLAN.test(place)) return null
  const cloud = `people/${owner}/vault/${place}`
  const straight = goes_straight({ path, bytes: size_of(content) })
  const body = straight
    ? text_of(content)
    : new Blob([/** @type {BlobPart} */ (content)])
  await store.upload(cloud, body, {
    contentType: straight ? 'text/markdown' : 'application/octet-stream',
    headers: { [CHAT_HEADER]: CHAT_ACTOR }
  })
  return { cloud, waiting: !straight }
}

/**
 * The VM's files, each write also sent to `on_write`. The write and edit
 * tools both write through here, so an edit reaches the cloud like a write.
 * @template {{ writeFile: Function, absolutePath?: Function }} T
 * @param {T} files
 * @param {(params: { path: string, content: string | Uint8Array }) => unknown} on_write
 * @returns {T}
 */
export const vault_writes = (files, on_write) => ({
  ...files,
  async writeFile(path, content, context) {
    const result = await files.writeFile(path, content, context)
    if (result?.ok) {
      const absolute = files.absolutePath
        ? (await files.absolutePath(path))?.value
        : path
      await on_write({ path: absolute ?? path, content })
    }
    return result
  }
})

/**
 * The write tool, handing `on_plan` each plan file it writes. It runs after
 * the file reached the cloud, so the page can open it.
 * @template {{ execute: (...args: any[]) => any }} T
 * @param {T} tool
 * @param {(params: { path: string, content: string }) => unknown} on_plan
 * @returns {T}
 */
export const plan_writes = (tool, on_plan) => ({
  ...tool,
  async execute(...args) {
    const result = await tool.execute(...args)
    const params = args.find(arg => arg && typeof arg.path === 'string')
    if (plan_place(params?.path)) await on_plan(params)
    return result
  }
})

/** Tell the page a plan was made. */
export const announce_plan = (/** @type {string} */ itemid) =>
  globalThis.dispatchEvent(new CustomEvent(PLAN_MADE, { detail: itemid }))

/**
 * Send one file chat wrote to the cloud. A failed upload says why in the
 * console and never fails the write.
 * @param {{ path: string, content: string | Uint8Array }} params
 * @param {{ owner?: string, store?: { upload: Function } | null }} where
 */
export const on_vault_write = async (params, where) => {
  const sent = await keep_vault_file(params, where).catch(error => {
    console.warn('vault upload failed', error)
    return null
  })
  if (sent?.waiting)
    globalThis.dispatchEvent(
      new CustomEvent(FILE_WAITING, { detail: vault_place(params.path) })
    )
  return sent
}

/** Open a plan the write tool made. */
export const on_plan_written = (/** @type {{ content: string }} */ params) => {
  const itemid = made_plan(params)
  if (itemid) announce_plan(itemid)
}
