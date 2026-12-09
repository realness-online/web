/**
 * p1: which path holds which itemid, kept as one page per person in the
 * bucket. A fresh server reads that page and one note, not the whole vault.
 * The page is derived: a miss falls back to the index, which writes it again.
 */
import { item_html, read_items } from '#root/lib/items.js'
import { read_frontmatter } from './frontmatter.js'
import { note_title } from './vault-notes.js'

const HEAD = `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Item ids</title></head>
<body><main>
<h1 itemprop="name">Item ids</h1>
`
const TAIL = `</main></body>
</html>
`

/**
 * The page, one `/note` item per path that carries an itemid.
 * @param {{ itemid: string, path: string }[]} entries
 */
export const itemid_page = entries =>
  HEAD +
  entries
    .map(({ itemid, path }) => item_html('note', { itemid, path }))
    .join('') +
  TAIL

/**
 * The paths a page holds, keyed by itemid. Anything else reads as no entries.
 * @param {string} text
 * @returns {Map<string, string>}
 */
export const itemid_entries = text => {
  const held = new Map()
  for (const { itemid, path } of read_items(text, 'note'))
    if (itemid && path) held.set(itemid, path)
  return held
}

/**
 * Notes read through the itemid page: one note, or none when the page is
 * missing the itemid or the note there no longer carries it.
 * @param {{ source: import('./vault-source.js').VaultSource, cache: { read: () => Promise<Map<string, string> | null>, write: (entries: { itemid: string, path: string }[]) => Promise<void> } }} config
 */
export const held_notes = ({ source, cache }) => ({
  /**
   * The itemid of each path, read the other way round, so a link to another
   * note needs no index.
   * @returns {Promise<Map<string, string> | null>}
   */
  async paths() {
    const listed = await cache.read()
    if (!listed) return null
    return new Map([...listed].map(([itemid, path]) => [path, itemid]))
  },
  /** @param {string} value */
  async row(value) {
    const listed = await cache.read()
    const path = listed?.get(value)
    if (!path) return null
    const text = await source.read(path)
    if (!text || read_frontmatter(text).data.itemid !== value) return null
    return { path, title: note_title(path), text }
  },
  /** @param {import('node:sqlite').DatabaseSync} db */
  async keep(db) {
    const entries = db
      .prepare('SELECT path, text FROM note')
      .all()
      .map(row => ({
        path: String(row.path),
        itemid: String(read_frontmatter(String(row.text)).data.itemid ?? '')
      }))
      .filter(({ itemid }) => itemid)
    await cache.write(entries)
  }
})

/**
 * The itemid a vault path carries: from the page when it has it, else from
 * the index, which is built only when the page is missing.
 * @param {{ held: ReturnType<typeof held_notes> | null, indexed: () => Promise<{ db: import('node:sqlite').DatabaseSync } | null> }} config
 * @returns {Promise<(path: string) => string | null>}
 */
export const itemid_lookup = async ({ held, indexed }) => {
  const paths = held ? await held.paths() : null
  if (paths) return near => paths.get(near) ?? null
  const index = await indexed()
  if (!index) return () => null
  const look_up = index.db.prepare('SELECT text FROM note WHERE path = ?')
  return near => {
    const other = look_up.get(near)
    const found = other
      ? /^itemid:\s*"?([^"\n]+)"?\s*$/m.exec(String(other.text))?.[1]
      : null
    return found ?? null
  }
}

/**
 * The itemid page of one person's vault, read once and written after a build.
 * @param {{ storage: import('./server.js').SyncStorage, owner: string }} config
 */
export const itemid_cache = ({ storage, owner }) => {
  const key = `indexes/itemids/${owner}.html`
  /** @type {Map<string, string> | null} */
  let held = null
  return {
    key,
    /** The itemid to path map, or null when the page is not there. */
    async read() {
      if (held) return held
      const file = await storage.get(key).catch(() => null)
      if (!file) return null
      held = itemid_entries(file.body.toString('utf8'))
      return held
    },
    /** @param {{ itemid: string, path: string }[]} entries */
    async write(entries) {
      held = new Map(entries.map(({ itemid, path }) => [itemid, path]))
      await storage.put(key, itemid_page(entries)).catch(() => null)
    },
    /** A write went through sync; the next read loads the page again. */
    changed() {
      held = null
    }
  }
}
