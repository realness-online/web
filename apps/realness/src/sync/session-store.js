/**
 * Session pages reduced to the plan names each message mentions, cached in
 * one derived page per person so sync and the graph read them once.
 */
import { gunzipSync as gunzip_sync } from 'node:zlib'
import { item_html, read_items } from '#root/lib/items.js'

const PARENT = -2
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
const unescape = text =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name])
const own = text => Buffer.from(text).toString('utf8')
const gzip_magic = Buffer.from('1f8b', 'hex')
export const page_text = body =>
  (body.subarray(0, 2).equals(gzip_magic) ? gunzip_sync(body) : body).toString(
    'utf8'
  )

const SESSION_TAG = /<article\b[^>]*itemtype="\/sessions\/session"[^>]*>/
const ARTICLE =
  /<article\b[^>]*itemtype="\/sessions\/message"[^>]*>([\s\S]*?)<\/article>/g
const TIMESTAMP = /<span itemprop="timestamp">([^<]+)<\/span>/
const SKIPPED = /<span itemprop="role">(?:system|toolResult)<\/span>/
const CONTENT =
  /<pre itemprop="(?:text|content)">([\s\S]*?)<\/pre>|<span itemprop="(?:text|path|command)">([\s\S]*?)<\/span>/g
const PLAN_TOKEN = /[a-z0-9][a-z0-9._/-]*\.md\b|projects\/[a-z0-9._/-]+/g
const CACHE_TYPE = 'session-touch'
const CACHE_HEAD = `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Session touches</title></head>
<body><main>
<h1 itemprop="name">Session touches</h1>
`
const CACHE_TAIL = `</main></body>
</html>
`

/** The itemid of a session page, when it carries one. */
export const session_itemid = html =>
  own(html.match(SESSION_TAG)?.[0]?.match(/itemid="([^"]+)"/)?.[1] ?? '')

/** Plan-name tokens in one session page, with the time of each message. */
export const session_hits = html =>
  [...html.matchAll(ARTICLE)].flatMap(match => {
    const ts = own(match[1].match(TIMESTAMP)?.[1] ?? '')
    if (!ts || SKIPPED.test(match[1])) return []
    const content = [...match[1].matchAll(CONTENT)]
      .map(part => part[1] ?? part[2])
      .join('\n')
    const tokens = [
      ...new Set(
        [...unescape(content).toLowerCase().matchAll(PLAN_TOKEN)].map(hit =>
          own(hit[0])
        )
      )
    ]
    return tokens.length ? [{ ts, tokens }] : []
  })

/** Patterns that find a plan path in a session message. */
export const plan_patterns = path => {
  const parts = path.split('/')
  const index = parts.at(-1) === 'index.md'
  const slug = index ? parts.at(PARENT) : parts.at(-1).replace(/\.md$/, '')
  return index ? [`${slug}/index.md`, `Projects/${slug}/`] : [`${slug}.md`]
}

const hits_text = hits =>
  hits.map(hit => `${hit.ts} ${hit.tokens.join(' ')}`).join('\n')

const parse_hits = text =>
  String(text ?? '')
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [ts, ...tokens] = line.split(' ')
      return { ts: ts ?? '', tokens }
    })
    .filter(hit => hit.ts)

/** A derived page of each session's plan tokens, so a new server reads one page. */
const session_cache = ({ storage, owner }) => {
  const key = `indexes/sessions/${owner}.html`
  /** @type {Map<string, { id: string, version: string, hits: { ts: string, tokens: string[] }[] }> | null} */
  let rows = null
  let loaded = false
  return {
    key,
    async read() {
      if (rows) return rows
      const file = await storage.get(key, { fast: true }).catch(() => null)
      if (!file) return null
      rows = new Map(
        read_items(file.body.toString('utf8'), CACHE_TYPE).map(row => [
          row.name,
          {
            id: String(row.id ?? ''),
            version: String(row.version ?? ''),
            hits: parse_hits(row.hits)
          }
        ])
      )
      loaded = true
      return rows
    },
    loaded_from_storage: () => loaded,
    async write(rows) {
      loaded = false
      const page =
        CACHE_HEAD +
        [...rows]
          .map(([name, row]) =>
            item_html(CACHE_TYPE, {
              name,
              id: row.id,
              version: row.version,
              hits: hits_text(row.hits)
            })
          )
          .join('') +
        CACHE_TAIL
      await storage.put(key, page).catch(() => null)
    }
  }
}

const session_caches = new WeakMap()
const cache_for = (storage, owner) => {
  if (!session_caches.has(storage)) session_caches.set(storage, new Map())
  const by_owner = session_caches.get(storage)
  if (!by_owner.has(owner))
    by_owner.set(owner, session_cache({ storage, owner }))
  return by_owner.get(owner)
}

const SESSION_BATCH = 2
const CACHE_SAVE_EVERY = 64

/** All session rows for one person, re-reading only changed pages. */
export const session_rows = async ({ storage, owner, log }) => {
  const prefix = `people/${owner}/vault/Sessions/`
  const listed = await storage.walk_meta(prefix).catch(() => ({}))
  const files = Object.entries(listed).filter(
    ([name, info]) =>
      /^(?!.*\.writer-)(?!.*\.conflict\.).*\.html(?:\.gz)?$/.test(name) &&
      info?.version
  )
  const cache = cache_for(storage, owner)
  const cached = await cache.read()
  /** @type {Map<string, { id: string, version: string, hits: { ts: string, tokens: string[] }[] }>} */
  const rows = new Map()
  const changed = []
  for (const [name, info] of files) {
    const old = cached?.get(name)
    if (old && old.version === info.version && old.id) rows.set(name, old)
    else changed.push([name, info.version])
  }
  let unsaved = 0
  for (let at = 0; at < changed.length; at += SESSION_BATCH) {
    const batch = changed.slice(at, at + SESSION_BATCH)
    // eslint-disable-next-line no-await-in-loop -- one batch in memory at a time
    const found = await Promise.all(
      batch.map(async ([name, version]) => {
        const page = await storage.get(`${prefix}${name}`).catch(() => null)
        const html = page ? page_text(page.body) : ''
        return [
          name,
          {
            id: html ? session_itemid(html) : '',
            version,
            hits: html ? session_hits(html) : []
          }
        ]
      })
    )
    for (const [name, row] of found) rows.set(name, row)
    unsaved += found.length
    if (unsaved >= CACHE_SAVE_EVERY) {
      // eslint-disable-next-line no-await-in-loop -- keeps partial progress after a restart
      await cache.write(rows)
      unsaved = 0
    }
  }
  const fresh = !cached || (cache.loaded_from_storage() && changed.length > 0)
  if (fresh || unsaved) await cache.write(rows)
  log?.(`dashboard sessions read: ${changed.length} of ${files.length}`)
  return rows
}
