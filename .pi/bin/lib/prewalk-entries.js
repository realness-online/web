import { readFileSync as read_file_sync } from 'node:fs'
import { readdir, readFile as read_file } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gunzipSync as gunzip_sync } from 'node:zlib'

const unzip = promisify(gunzip)
const ARTICLE =
  /<article itemscope itemtype="\/sessions\/custom"[^>]*><span itemprop="customType">prewalk<\/span><div itemprop="data" itemscope>([\s\S]*?)<\/div>/g
const FIELD = /<span itemprop="(\w+)">([^<]*)<\/span>/g
const PAGE = /\.html(\.gz)?$/

/**
 * @typedef {{ kind: string, plan: string, session: string, node: string, at: string } & Record<string, string>} Entry
 */

/**
 * The session id in a session page's file name, `<time>_<id>.html.gz`.
 * @param {string} name
 */
const session_of_page = name => name.replace(PAGE, '').split('_').at(-1) ?? ''

/** @param {string} text */
const unescape = text =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')

/**
 * Prewalk's entries on one session page, oldest first. An entry without a plan
 * takes the plan of the session's nearest bind, the one before it or else the next.
 * @param {string} html
 * @param {string} session
 * @returns {Entry[]}
 */
export const prewalk_entries = (html, session) => {
  const entries = [...html.matchAll(ARTICLE)].map(([, body]) => {
    const fields = Object.fromEntries([...body.matchAll(FIELD)].map(([, key, value]) => [key, unescape(value)]))
    return /** @type {Entry} */ ({ plan: '', node: '', at: '', ...fields, session })
  })
  const binds = entries.filter(entry => entry.kind === 'bind')
  for (const entry of entries) {
    if (entry.plan) continue
    if (entry.kind === 'bind') entry.plan = entry.node
    else entry.plan = (binds.filter(bind => bind.at <= entry.at).at(-1) ?? binds[0])?.node ?? ''
  }
  return entries
}

/**
 * Session page names, newest first.
 * @param {string[]} names
 */
const newest_first = names => names.filter(name => PAGE.test(name)).sort((a, b) => b.localeCompare(a))

/**
 * Prewalk's entries on one session page file, read synchronously; for scripts.
 * @param {string} path
 */
export const page_entries = path => {
  const raw = read_file_sync(path)
  const html = (path.endsWith('.gz') ? gunzip_sync(raw) : raw).toString()
  return prewalk_entries(html, session_of_page(path.split('/').at(-1) ?? ''))
}

/**
 * Prewalk's entries for one plan across the newest session pages, oldest first.
 * Reads without blocking, so pi stays free for typing.
 * @param {string} dir
 * @param {string} plan
 * @param {number} pages how many of the newest pages to read
 */
export const plan_entries = async (dir, plan, pages) => {
  const names = newest_first(await readdir(dir).catch(() => [])).slice(0, pages)
  const read = async (/** @type {string} */ name) => {
    const raw = await read_file(join(dir, name)).catch(() => null)
    if (!raw) return []
    const html = (name.endsWith('.gz') ? await unzip(raw).catch(() => Buffer.from('')) : raw).toString()
    return prewalk_entries(html, session_of_page(name))
  }
  return (await Promise.all(names.map(read)))
    .flat()
    .filter(entry => entry.plan === plan)
    .sort((a, b) => a.at.localeCompare(b.at))
}

/**
 * The plan a session last bound, from its own page.
 * @param {string} dir
 * @param {string} session
 */
export const bound_in_page = async (dir, session) => {
  const name = (await readdir(dir).catch(() => [])).find(file => PAGE.test(file) && session_of_page(file) === session)
  if (!name) return ''
  const raw = await read_file(join(dir, name))
  const html = (name.endsWith('.gz') ? await unzip(raw) : raw).toString()
  return (
    prewalk_entries(html, session)
      .filter(entry => entry.kind === 'bind')
      .at(-1)?.node ?? ''
  )
}
