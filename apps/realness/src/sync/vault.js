/**
 * vlt1: the vault door. It reads one person's vault through a source - the
 * Mac's folder, or cloud storage - and searches an index it builds from that
 * source. Read-only, for the vault owner alone; a path cannot leave the vault
 * or name a dot path.
 */
import { join, normalize, posix, sep } from 'node:path'
import { read_frontmatter } from './frontmatter.js'
import { artifact_file, artifact_list } from './vault-artifacts.js'
import { article_summary, newest_first } from './vault-articles.js'
import { tool_page } from './vault-pages.js'
import { is_plan_path, plan_listed, plan_summary } from './vault-plans.js'
import { blog_page } from './blog-pages.js'
import { project_root } from '#root/src/settings/layout.js'
import { harness_root } from '#root/src/harness/settings.js'
import { diagram_svg, owner_poster } from './vault-posters.js'
import { vault_notes } from './vault-notes.js'
import { held_notes, itemid_lookup } from './vault-itemids.js'

const LIMIT_MAX = 25
/** Notes a search returns when the caller does not say. */
export const LIMIT_DEFAULT = 10
const OPEN = '\u0001'
const CLOSE = '\u0002'

/**
 * The note a relative href names, as its itemid, or null when the href leaves
 * the vault or names a note the index does not hold.
 * @param {string} href a link as the note wrote it
 * @param {string} path the note's vault path
 * @param {(path: string) => string | null} itemid_at an itemid from a vault path
 * @returns {string | null}
 */
const itemid_for = (href, path, itemid_at) => {
  const clean = href.trim().replace(/^<|>$/g, '')
  if (
    !clean ||
    clean.startsWith('/') ||
    clean.startsWith('#') ||
    /^[a-z]+:/i.test(clean)
  )
    return null
  const near = normalize(join(path, '..', decodeURIComponent(clean)))
  return near.startsWith('..') ? null : itemid_at(near)
}

/**
 * The note's body links that name another vault note, as href to itemid. The
 * view rewrites the rendered anchors, so code fences keep their examples.
 * @param {string} text the note's body
 * @param {string} path the note's vault path
 * @param {(path: string) => string | null} itemid_at an itemid from a vault path
 * @returns {Record<string, string>}
 */
const links_of = (text, path, itemid_at) => {
  const links = {}
  for (const [, href] of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const itemid = itemid_for(href, path, itemid_at)
    if (itemid) links[href] = `/vault${itemid}`
  }
  return links
}

/**
 * The maps a note's `related:` key holds, ignoring anything else the key could
 * have been written as.
 * @param {unknown} value
 * @returns {Record<string, unknown>[]}
 */
const related_entries = value =>
  Array.isArray(value)
    ? value.filter(entry => typeof entry === 'object' && entry !== null)
    : []

/**
 * A plan's `related:` header links, each href resolved against the note's own
 * folder. A note the vault holds answers with its itemid; every other href is
 * left as written.
 * @param {Record<string, unknown>[]} entries the note's `related:` maps
 * @param {string} path the note's vault path
 * @param {(path: string) => string | null} itemid_at an itemid from a vault path
 * @returns {{ title: string, href: string }[]}
 */
const related_of = (entries, path, itemid_at) =>
  entries.map(entry => {
    const title = String(entry.title ?? '')
    const clean = String(entry.href ?? '').replace(/^\/vault#\//, '/vault/')
    const itemid = itemid_for(clean, path, itemid_at)
    return { title, href: itemid ? `/vault${itemid}` : clean }
  })

/**
 * The same token rule as the memory index: words, OR'd, last one a prefix.
 * @param {unknown} text
 * @returns {string | null} an FTS5 match, or null when no word is long enough
 */
const to_match = text => {
  const words = [
    ...new Set(
      String(text)
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter(word => word.length > 1)
    )
  ]
  if (!words.length) return null
  const last = words.length - 1
  return words
    .map((word, i) => `"${word}"${i === last ? '*' : ''}`)
    .join(' OR ')
}

/** Images a note shows from its own folder, by extension. */
const ATTACHMENTS = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
}

/**
 * The vault path of an image a note names, or null when the name leaves the
 * note's folder or is no image.
 * @param {string} note the note's vault path
 * @param {unknown} name the image's path, relative to the note
 * @returns {{ path: string, type: string } | null}
 */
export const attachment_path = (note, name) => {
  const type =
    ATTACHMENTS[
      /** @type {keyof typeof ATTACHMENTS} */ (
        posix.extname(String(name ?? '')).toLowerCase()
      )
    ]
  if (!type) return null
  const folder = posix.dirname(note)
  const path = posix.normalize(
    posix.join(folder, decodeURIComponent(String(name)))
  )
  const inside =
    folder === '.' ? !path.startsWith('..') : path.startsWith(`${folder}/`)
  return inside ? { path, type } : null
}

/** Files the door reads: a note, a tool page, and the styles and scripts beside it. */
const READABLE = ['.md', '.html', '.css', '.js']

/**
 * A vault-relative path the door reads, or null when it would step outside.
 * @param {unknown} path
 * @returns {string | null}
 */
const note_path = path => {
  const clean = normalize(String(path ?? '')).replace(/^\/+/, '')
  if (!READABLE.some(ends => clean.endsWith(ends)) || clean.startsWith('..'))
    return null
  if (clean.split(sep).some(part => !part || part.startsWith('.'))) return null
  return clean
}

/**
 * @typedef {{ path: string, title: string, text: string }} VaultHit one ranked note; `text` marks matches with `**`
 */

/**
 * Scratch files, read from the Mac's disk on each call.
 * @param {string | null | undefined} artifacts
 */
const artifact_readers = artifacts => ({
  /**
   * Scratch files in one folder, for the owner only.
   * @param {string} [path]
   * @returns {Promise<{ path: string, name: string, kind: 'folder' | 'file', size: number, mtime_ms: number }[]>}
   */
  async artifacts(path = '') {
    if (!artifacts) return []
    return await artifact_list(artifacts, path)
  },
  /**
   * One scratch file's text, for the owner only.
   * @param {string} path
   * @returns {Promise<{ path: string, text: string } | null>}
   */
  async artifact(path = '') {
    if (!artifacts) return null
    return await artifact_file(artifacts, path)
  }
})

/** The folders that hold plans. */
const PLAN_FOLDERS = ['Projects', 'Archive/Projects']

/**
 * Every plan the plan folders list, last updated first, named from the
 * listing alone. No note is read, so the list costs one listing per folder.
 * @param {import('./vault-source.js').VaultSource} source
 */
const plan_list = async source => {
  const listed = Object.assign(
    {},
    ...(await Promise.all(PLAN_FOLDERS.map(folder => source.list(folder))))
  )
  return Object.entries(listed)
    .filter(([path]) => is_plan_path(path))
    .sort(([, a], [, b]) => b.updated.localeCompare(a.updated))
    .map(([path, { updated }]) =>
      plan_listed(
        path,
        updated,
        path.endsWith('/index.md') &&
          Boolean(listed[path.replace(/index\.md$/, 'scout.html')])
      )
    )
}

/**
 * One plan's whole summary, read from its note; null when the path names no
 * plan.
 * @param {import('./vault-source.js').VaultSource} source
 * @param {unknown} path
 */
const plan_read = async (source, path) => {
  const clean = typeof path === 'string' && is_plan_path(path) ? path : null
  const text = clean ? await source.read(clean) : null
  return clean && text !== null ? plan_summary(clean, text) : null
}

/**
 * Notes that match a word-index query, best first.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} match
 * @param {number} limit
 */
const search_notes = (db, match, limit) =>
  db
    .prepare(
      `SELECT n.path, n.title, snippet(note_fts, 1, ?, ?, ' ... ', 24) AS snippet
       FROM note_fts JOIN note n ON n.rowid = note_fts.rowid
       WHERE note_fts MATCH ? ORDER BY bm25(note_fts, 4.0, 1.0) LIMIT ?`
    )
    .all(OPEN, CLOSE, match, Math.min(LIMIT_MAX, Math.max(1, limit)))
    .map(row => ({
      path: String(row.path),
      title: String(row.title),
      text: String(row.snippet ?? '')
        .replaceAll(OPEN, '**')
        .replaceAll(CLOSE, '**')
    }))

/**
 * The vault door sync serves at `/v1/vault/`.
 * @param {{ source: import('./vault-source.js').VaultSource | null, owner: string | null, dir?: string | null, artifacts?: string | null, cache?: { read: () => Promise<Map<string, string> | null>, write: (entries: { itemid: string, path: string }[]) => Promise<void>, changed: () => void } | null, notes_cache?: ReturnType<typeof import('./vault-notes.js').note_cache> | null }} config
 */
export const vault_door = ({
  source,
  owner,
  dir = null,
  artifacts = null,
  cache = null,
  notes_cache = null
}) => {
  const ready = Boolean(source && owner)
  const notes = source ? vault_notes(source, { cache: notes_cache }) : null
  const held = source && cache ? held_notes({ source, cache }) : null
  /** The index, up to date, or null for a door with no source. */
  const indexed = async () => {
    if (!notes) return null
    await notes.ready()
    return notes
  }
  /**
   * The index row of the note one itemid names.
   * @param {unknown} itemid
   */
  const note_row = async itemid => {
    const value = typeof itemid === 'string' ? itemid : ''
    const page = value && held ? await held.row(value) : null
    if (page) return page
    const index = value ? await indexed() : null
    if (!index) return null
    const escaped = value.replace(/[\\%_]/g, '\\$&')
    const row = index.db
      .prepare(
        "SELECT path, title, text FROM note WHERE text LIKE ? ESCAPE '\\' LIMIT 1"
      )
      .get(`%\nitemid: "${escaped}"%`)
    await held?.keep(index.db)
    return row
  }
  return {
    ready,
    /** A write went through sync; the next read lists the source again. */
    changed: () => {
      notes?.changed()
      cache?.changed()
    },
    /**
     * @param {unknown} query
     * @param {number} [limit]
     * @returns {Promise<VaultHit[]>}
     */
    async search(query, limit = LIMIT_DEFAULT) {
      const match = to_match(query)
      const index = match ? await indexed() : null
      return index && match ? search_notes(index.db, match, limit) : []
    },
    plans: async () => (source ? await plan_list(source) : []),
    /** @param {unknown} path */
    plan: async path => (source ? await plan_read(source, path) : null),
    /**
     * Every article the index holds, newest first. A note that is not an
     * article is left out.
     * @returns {Promise<import('./vault-articles.js').ArticleSummary[]>}
     */
    async articles() {
      const index = await indexed()
      if (!index) return []
      return newest_first(
        index.db
          .prepare("SELECT path, text FROM note WHERE path LIKE 'Areas/Blog/%'")
          .all()
          .map(row => article_summary(String(row.path), String(row.text)))
          .filter(article => article !== null)
      )
    },
    /**
     * A page an article frames, when the blog app publishes it by that name.
     * @param {unknown} name
     * @returns {Promise<string | null>}
     */
    blog_page(name) {
      return dir
        ? blog_page(harness_root(project_root) ?? project_root, dir, name)
        : Promise.resolve(null)
    },
    /**
     * One of the owner's posters, as `<created>.svg`, or null.
     * @param {unknown} name
     * @returns {Promise<string | null>}
     */
    poster(name) {
      return owner_poster(held, owner, name)
    },
    /**
     * One blog diagram's SVG, or null when the vault has no such diagram.
     * @param {unknown} name
     * @returns {Promise<string | null>}
     */
    diagram(name) {
      return dir ? diagram_svg(dir, name) : Promise.resolve(null)
    },
    /**
     * Every tool page in the vault, by title.
     * @returns {Promise<import('./vault-pages.js').ToolPage[]>}
     */
    async pages() {
      if (!source) return []
      const listed = await source.list()
      const paths = Object.keys(listed).filter(path => path.endsWith('.html'))
      const texts = await Promise.all(paths.map(path => source.read(path)))
      return paths
        .map((path, at) =>
          texts[at] === null ? null : tool_page(path, String(texts[at]))
        )
        .filter(page => page !== null)
        .sort((a, b) => a.title.localeCompare(b.title))
    },
    ...artifact_readers(artifacts),
    /**
     * Every note in the vault, with its last change time, for the dashboard.
     * @returns {Promise<{ path: string, text: string, changed: string }[]>}
     */
    async entries() {
      const index = await indexed()
      if (!index) return []
      const listed = index.files()
      return index.db
        .prepare('SELECT path, text FROM note')
        .all()
        .map(row => ({
          path: String(row.path),
          text: String(row.text),
          changed: listed[String(row.path)]?.updated ?? ''
        }))
    },
    /**
     * One file's text, or null when the path is not one the door reads.
     * @param {unknown} path
     * @returns {Promise<string | null>}
     */
    async note(path) {
      const clean = note_path(path)
      if (!clean || !source) return null
      return await source.read(clean.split(sep).join('/'))
    },
    /**
     * An image beside the note one itemid names, with the storage path `can`
     * decides on.
     * @param {{ itemid?: unknown, name?: unknown }} query
     * @returns {Promise<{ storage: string, type: string, body: Buffer } | null>}
     */
    async attachment({ itemid, name }) {
      const row = await note_row(itemid)
      const found = row ? attachment_path(String(row.path), name) : null
      const body = found && source ? await source.bytes(found.path) : null
      if (!found || !body) return null
      return {
        storage: `people/${owner}/vault/${found.path}`,
        type: found.type,
        body
      }
    },
    /**
     * The poster file one itemid names, with the storage path `can` decides on.
     * @param {{ itemid?: unknown }} query
     * @returns {Promise<{ path: string, storage: string, text: string } | null>}
     */
    async poster_file({ itemid }) {
      const value = typeof itemid === 'string' ? itemid : ''
      const found = value && held ? await held.poster(value) : null
      if (!found) return null
      return { ...found, storage: `people/${owner}/vault/${found.path}` }
    },
    /**
     * The note one itemid names, with the storage path `can` decides on. There
     * is no lookup by key: a key skips every right.
     * @param {{ itemid?: unknown }} query
     * @returns {Promise<{ path: string, storage: string, title: string, text: string, itemid: string | null, layout: string, created: string, related: { title: string, href: string }[], links: Record<string, string> } | null>}
     */
    async shared({ itemid }) {
      const row = await note_row(itemid)
      if (!row) return null
      const raw = String(row.text)
      const { data, body: text } = read_frontmatter(raw)
      const itemid_at = await itemid_lookup({ held, indexed })
      return {
        path: String(row.path),
        storage: `people/${owner}/vault/${String(row.path)}`,
        title: String(row.title),
        text,
        itemid: data.itemid ? String(data.itemid) : null,
        layout: data.layout ? String(data.layout) : '',
        created: data.created ? String(data.created) : '',
        related: related_of(
          related_entries(data.related),
          String(row.path),
          itemid_at
        ),
        links: links_of(text, String(row.path), itemid_at)
      }
    }
  }
}
