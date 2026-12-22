/**
 * w1: the search index a vault door builds from its source. It is derived:
 * a listing rebuilds it, so it keeps no state of its own. Only notes whose
 * version changed are read again.
 */
import { DatabaseSync } from 'node:sqlite'
import { item_html, read_items } from '#root/lib/items.js'
import { timed } from './timing.js'

/** A note longer than this, in characters, stays out of the index. */
const NOTE_BYTES = 524_288
const TOKENIZE = `unicode61 remove_diacritics 2 tokenchars '_'`
/** How long a listing stays fresh before a read lists again. */
const FRESH_MS = 2000
/** How many notes the index reads from storage at the same time. */
const READ_AT_ONCE = 128
const CACHE_TYPE = 'note-row'
const CACHE_HEAD = `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Notes</title></head>
<body><main>
<h1 itemprop="name">Notes</h1>
`
const CACHE_TAIL = `</main></body>
</html>
`

/** A derived page of note rows, so a new server reads one page instead of every note. */
export const note_cache = ({ storage, owner }) => {
  const key = `indexes/notes/${owner}.html`
  /** @type {Map<string, Record<string, string>> | null} */
  let rows = null
  let loaded = false
  return {
    key,
    /** Rows by path, or null when the page is not there. */
    async read() {
      if (rows) return rows
      const file = await storage.get(key, { fast: true }).catch(() => null)
      if (!file) return null
      rows = new Map(
        read_items(file.body.toString('utf8'), CACHE_TYPE).map(row => [
          row.path,
          row
        ])
      )
      loaded = true
      return rows
    },
    loaded_from_storage: () => loaded,
    /** @param {{ path: string, version: string, updated: string, title: string, text: string }[]} entries */
    async write(entries) {
      rows = new Map(entries.map(row => [row.path, row]))
      loaded = false
      const page =
        CACHE_HEAD +
        entries
          .map(({ path, version, updated, title, text }) =>
            item_html(CACHE_TYPE, { path, version, updated, title, text })
          )
          .join('') +
        CACHE_TAIL
      await storage.put(key, page).catch(() => null)
    }
  }
}

/**
 * A note's title. A folder plan, `<Plan>/index.md`, is named by its folder,
 * since its filename names every folder plan alike.
 * @param {string} path
 */
export const note_title = path => {
  const name = path.split('/').pop()?.replace(/\.md$/, '') ?? path
  const FOLDER = -2
  return name === 'index' ? (path.split('/').at(FOLDER) ?? name) : name
}

const open = () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE note (
      path TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      mtime_ms REAL NOT NULL,
      title TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE note_fts USING fts5(
      title, text, content = 'note', content_rowid = 'rowid',
      tokenize = "${TOKENIZE}"
    );
    CREATE TRIGGER note_ai AFTER INSERT ON note BEGIN
      INSERT INTO note_fts(rowid, title, text) VALUES (new.rowid, new.title, new.text);
    END;
    CREATE TRIGGER note_ad AFTER DELETE ON note BEGIN
      INSERT INTO note_fts(note_fts, rowid, title, text) VALUES ('delete', old.rowid, old.title, old.text);
    END;
  `)
  return db
}

/**
 * @param {import('./vault-source.js').VaultSource} source
 * @param {{ fresh_ms?: number, now?: () => number, cache?: ReturnType<typeof note_cache> | null }} [options]
 */
export const vault_notes = (
  source,
  { fresh_ms = FRESH_MS, now = Date.now, cache = null } = {}
) => {
  const db = open()
  /** @type {Record<string, import('./vault-source.js').VaultFile>} */
  let files = {}
  let checked = -Infinity
  /** @type {Promise<void> | null} */
  let running = null
  let seeded = false

  const refresh = async () => {
    const listed = await timed('list', () =>
      source.list_markdown ? source.list_markdown() : source.list()
    )
    const drop = db.prepare('DELETE FROM note WHERE path = ?')
    const insert = db.prepare(
      'INSERT INTO note(path, version, mtime_ms, title, text) VALUES (?, ?, ?, ?, ?)'
    )
    const first = !seeded
    const cached = first && cache ? await cache.read() : null
    if (cached)
      for (const [path, row] of cached)
        if (listed[path]?.version === row.version)
          insert.run(
            path,
            row.version,
            Date.parse(listed[path].updated),
            row.title,
            row.text
          )
    const known_after = new Map(
      db
        .prepare('SELECT path, version FROM note')
        .all()
        .map(row => [String(row.path), String(row.version)])
    )
    const changed = Object.entries(listed).filter(
      ([path, { version }]) =>
        path.endsWith('.md') && known_after.get(path) !== version
    )
    await timed(`read(${changed.length})`, async () => {
      for (let start = 0; start < changed.length; start += READ_AT_ONCE) {
        const batch = changed.slice(start, start + READ_AT_ONCE)
        // eslint-disable-next-line no-await-in-loop -- one batch in memory at a time
        const texts = await Promise.all(
          batch.map(([path]) => source.read(path))
        )
        batch.forEach(([path, { version, updated }], at) => {
          const text = texts[at]
          if (known_after.has(path)) drop.run(path)
          if (text === null || text.length > NOTE_BYTES) return
          insert.run(path, version, Date.parse(updated), note_title(path), text)
        })
      }
    })
    for (const path of known_after.keys()) if (!listed[path]) drop.run(path)
    if (first && cache) {
      const writes_cache =
        !cached || (cache.loaded_from_storage() && changed.length > 0)
      if (writes_cache)
        await cache.write(
          db
            .prepare('SELECT path, version, title, text FROM note')
            .all()
            .map(row => ({
              path: String(row.path),
              version: String(row.version),
              updated: listed[String(row.path)]?.updated ?? '',
              title: String(row.title),
              text: String(row.text)
            }))
        )
    }
    seeded = true
    files = listed
  }

  return {
    db,
    /** Every file the last listing held, by vault path. */
    files: () => files,
    /** Bring the index up to date when its listing is older than `fresh_ms`. */
    async ready() {
      if (!running && now() - checked >= fresh_ms)
        running = refresh().finally(() => {
          checked = now()
          running = null
        })
      const waiting = running
      if (waiting) await timed('index', () => waiting)
    },
    /** A write went through sync; the next read lists again. */
    changed() {
      checked = -Infinity
    }
  }
}
