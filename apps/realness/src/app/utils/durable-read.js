/**
 * Reads of the root conversation straight from durable storage, with no
 * harness: the transcript, the tail, and the newest entry of a kind.
 */
/**
 * The part of durable's storage these reads use.
 * @typedef {{
 *   conversation: (id: number, context: unknown) => Promise<unknown>,
 *   findLatestHeadMarker: (id: number, before: undefined, context: unknown) => Promise<any>,
 *   scanEntries: (query: object, limit: number, cursor: unknown, context: unknown) => Promise<{ items: any[], next?: unknown }>
 * }} DurableStorage
 */

const ROOT = 1
const PAGE = 200

/** Every page of a scan; each page's cursor names the next. */
const scan_all = async (storage, query, cursor, context) => {
  const page = await storage.scanEntries(query, PAGE, cursor, context)
  if (page.next === undefined) return page.items
  return [
    ...page.items,
    ...(await scan_all(storage, query, page.next, context))
  ]
}

/**
 * The root conversation's active messages, read straight from storage with no
 * harness: the newest head marker, then every later non-head entry. In-place
 * edits are not applied; Explorer writes none.
 * @param {DurableStorage} storage
 * @param {unknown} context
 */
export const readTranscript = async (storage, context) => {
  if (!(await storage.conversation(ROOT, context))) return []
  const marker = await storage.findLatestHeadMarker(ROOT, undefined, context)
  const query = {
    conversationId: ROOT,
    order: 'ascending',
    ...(marker ? { minEntryId: marker.head } : {})
  }
  const range = await scan_all(storage, query, undefined, context)
  const active = marker
    ? [marker, ...range.filter(entry => entry.head === undefined)]
    : range
  return active.flatMap(entry => entry.model ?? [])
}

/**
 * The root conversation's newest entry id: the log's tail, 0 when empty.
 * @param {DurableStorage} storage
 * @param {unknown} context
 */
export const readTail = async (storage, context) => {
  if (!(await storage.conversation(ROOT, context))) return 0
  const page = await storage.scanEntries(
    { conversationId: ROOT, order: 'descending' },
    1,
    undefined,
    context
  )
  return page.items[0]?.id ?? 0
}

/**
 * Every message the log holds, oldest first, past any head marker a reset
 * wrote: the whole chat, including the turns before an old reset.
 * @param {DurableStorage} storage
 * @param {unknown} context
 */
export const read_history = async (storage, context) => {
  if (!(await storage.conversation(ROOT, context))) return []
  const entries = await scan_all(
    storage,
    { conversationId: ROOT, order: 'ascending' },
    undefined,
    context
  )
  return entries.flatMap(entry => entry.model ?? [])
}

/**
 * The newest entry of one of `kinds`, scanning back from the tail.
 * @param {DurableStorage} storage
 * @param {string[]} kinds
 * @param {unknown} context
 */
export const findLatestKind = async (storage, kinds, context) => {
  if (!(await storage.conversation(ROOT, context))) return undefined
  const entries = await scan_all(
    storage,
    { conversationId: ROOT, order: 'descending' },
    undefined,
    context
  )
  return entries.find(entry => kinds.includes(entry.kind))
}
