/**
 * q1: a search index per shared folder, `orgs/+name/`. It lives in memory,
 * is built from the pages on the first search, and follows every write and
 * delete after that. Only paths are kept; a reader opens the page itself.
 */
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync as gunzip_sync } from 'node:zlib'

const READS = 32
const TEXT = /\.(html|md|txt)(\.gz)?$/
const SHARED = /^(orgs\/\+[^/]+\/)/
const SESSIONS = /^people\/\+[^/]+\/vault\/Sessions\/$/
const GZIP = 0x1f8b
const SHORTEST = 2

/** The shared folder a path sits in, or null. */
export const folder_of = (/** @type {string} */ path) =>
  SHARED.exec(path)?.[1] ?? null

/** A page's text; a packed session is gzip under its `.gz` name. */
const text_of = (/** @type {Buffer} */ body) =>
  (body.length > 1 && body.readUInt16BE(0) === GZIP
    ? gunzip_sync(body)
    : body
  ).toString('utf8')

/** The words of a page, without its tags, scripts, or styles. */
const words_of = (/** @type {string} */ text) =>
  text
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')

/**
 * A typed question as an FTS5 match: each word quoted, joined with OR, the
 * last also matched as a word start. bm25 ranks pages with more words higher.
 */
const terms_of = (/** @type {string} */ question) => [
  ...new Set(
    question
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .filter(term => term.length >= SHORTEST)
  )
]

export const match_of = (/** @type {string} */ question) => {
  const terms = terms_of(question)
  if (!terms.length) return null
  const quoted = terms.map(term => `"${term}"`)
  quoted[quoted.length - 1] += '*'
  return quoted.join(' OR ')
}

/**
 * @param {{ get: Function, walk: Function }} storage
 */
export const folder_index = storage => {
  /** @type {Map<string, Promise<{ db: DatabaseSync, rows: Map<string, number>, paths: Map<number, string> }>>} */
  const folders = new Map()
  let next_row = 1

  const put = async (index, path) => {
    const page = await storage.get(path)
    const old = index.rows.get(path)
    if (old !== undefined) {
      index.db.prepare('delete from page where rowid = ?').run(old)
      index.paths.delete(old)
      index.rows.delete(path)
    }
    if (!page) return
    const row = next_row++
    index.db
      .prepare('insert into page(rowid, text) values (?, ?)')
      .run(row, words_of(text_of(page.body)))
    index.rows.set(path, row)
    index.paths.set(row, path)
  }

  const build = async (/** @type {string} */ folder) => {
    const db = new DatabaseSync(':memory:')
    db.exec(
      "create virtual table page using fts5(text, content='', contentless_delete=1, tokenize='porter unicode61')"
    )
    const index = { db, rows: new Map(), paths: new Map() }
    const names = Object.keys(await storage.walk(folder)).filter(name =>
      TEXT.test(name)
    )
    const reader = async () => {
      const name = names.pop()
      if (name === undefined) return
      await put(index, `${folder}${name}`)
      await reader()
    }
    await Promise.all(Array.from({ length: READS }, reader))
    return index
  }

  const index_for = (/** @type {string} */ folder) => {
    if (!folders.has(folder)) folders.set(folder, build(folder))
    return /** @type {ReturnType<typeof build>} */ (folders.get(folder))
  }

  return {
    /**
     * Pages in a shared folder that match a question, best first.
     * @param {string} folder `orgs/+name/`
     * @param {string} question
     * @param {number} limit
     * @returns {Promise<string[]>}
     */
    async search(folder, question, limit) {
      const match = match_of(question)
      if (!match || folder_of(folder) !== folder) return []
      const index = await index_for(folder)
      return index.db
        .prepare(
          'select rowid from page where page match ? order by bm25(page) limit ?'
        )
        .all(match, limit)
        .map(
          ({ rowid }) => /** @type {string} */ (index.paths.get(Number(rowid)))
        )
    },

    /**
     * A write or delete landed: an index already built reads the page again.
     * @param {string} path
     */
    async changed(path) {
      const folder = folder_of(path)
      if (!folder || !TEXT.test(path) || !folders.has(folder)) return
      await put(await index_for(folder), path)
    },

    /**
     * Build a folder's index now, so the first search does not wait for it.
     * @param {string} folder
     */
    async warm(folder) {
      if (folder_of(folder) !== folder) return
      await index_for(folder)
    },

    /**
     * Drop a folder's index, to free its memory once the search that built
     * it is done.
     * @param {string} folder
     */
    async forget(folder) {
      const built = folders.get(folder)
      if (!built) return
      folders.delete(folder)
      ;(await built).db.close()
    },

    /**
     * Pages in a folder that hold every word of the question, newest name
     * first. Reads one batch at a time and keeps no index, so a folder of
     * thousands of pages stays flat in memory and stops at `limit`.
     * @param {string} folder
     * @param {string} question
     * @param {number} limit
     * @returns {Promise<string[]>}
     */
    async scan(folder, question, limit) {
      const terms = terms_of(question)
      if (!terms.length || !SESSIONS.test(folder)) return []
      const names = Object.keys(await storage.walk(folder))
        .filter(name => TEXT.test(name))
        .toReversed()
      const hits = []
      const batch = async (at = 0) => {
        if (at >= names.length || hits.length >= limit) return
        const paths = names
          .slice(at, at + READS)
          .map(name => `${folder}${name}`)
        const pages = await Promise.all(
          paths.map(async path => {
            const page = await storage.get(path)
            if (!page) return null
            const text = words_of(text_of(page.body)).toLowerCase()
            return terms.every(term => text.includes(term)) ? path : null
          })
        )
        hits.push(...pages.filter(Boolean))
        await batch(at + READS)
      }
      await batch()
      return hits.slice(0, limit)
    }
  }
}
