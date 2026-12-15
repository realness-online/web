/**
 * gz3: a session synced under its packed name `x.html.gz` was stored as
 * `x.html.gz.gz`. Fold each one into `x.html.gz`, the name sync gives a
 * session: delete it when the twin holds the same page, merge it when the
 * pages differ, and rename it when there is no twin. Works on a raw adapter.
 */
import { at_most } from '#root/lib/at-most.js'
import { gunzipSync as gunzip_sync, gzipSync as gzip_sync } from 'node:zlib'
import { merge_session } from '#root/src/files/session-merge.js'

const DOUBLE = /\/vault\/Sessions\/[^/]+\.html\.gz\.gz$/
const GZIP = Buffer.from('1f8b', 'hex')

/** @param {Buffer} bytes */
const packed = bytes => bytes.subarray(0, GZIP.length).equals(GZIP)

/** The page's text, however many times it was zipped. */
export const unpack = bytes => {
  let plain = bytes
  while (packed(plain)) plain = gunzip_sync(plain)
  return plain.toString('utf8')
}

const ROW = '<article '

/** Two copies of one page as one: the twin's head, then every row of both. */
const merge_pages = (ours, theirs) => {
  const split = text => {
    const lines = text.endsWith('\n') ? text : `${text}\n`
    const at = lines.indexOf(ROW)
    return at < 0 ? null : { head: lines.slice(0, at), rows: lines.slice(at) }
  }
  const a = split(ours)
  const b = split(theirs)
  if (!a || !b) return null
  const rows = merge_session('x.html', Buffer.from(a.rows), Buffer.from(b.rows))
  return rows ? a.head + rows.toString('utf8') : null
}

/** How many pairs fold at once. */
const AT_ONCE = 16

/**
 * @param {{ walk: Function, get: Function, put: Function, delete: Function }} storage
 * @param {{ write?: boolean }} [options]
 */
export const fold_double_gz = async (storage, { write = false } = {}) => {
  const keys = await storage.walk('')
  const doubles = Object.keys(keys)
    .filter(key => DOUBLE.test(key))
    .sort()
  const result = { same: [], merged: [], renamed: [], kept: [], done: 0 }
  const fold = async source => {
    const target = source.slice(0, -'.gz'.length)
    const theirs = unpack((await storage.get(source)).body)
    let page = theirs
    let kind = 'renamed'
    if (target in keys) {
      const ours = unpack((await storage.get(target)).body)
      if (ours === theirs) kind = 'same'
      else {
        page = merge_pages(ours, theirs)
        kind = page === null ? 'kept' : 'merged'
      }
    }
    result[kind].push(source)
    if (!write || kind === 'kept') return
    if (kind !== 'same') await storage.put(target, gzip_sync(page))
    await storage.delete(source)
    result.done++
  }
  await at_most(doubles, AT_ONCE, fold)
  for (const kind of ['same', 'merged', 'renamed', 'kept']) result[kind].sort()
  return result
}
