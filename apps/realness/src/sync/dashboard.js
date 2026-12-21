/**
 * The dashboard and gates for one person's cloud vault: built from the
 * notes and session pages sync stores, so every person gets them.
 */
import { gunzipSync as gunzip_sync } from 'node:zlib'
import {
  dashboard_from,
  finished_from,
  render_dashboard,
  waiting_from
} from '../dashboard/build.js'
import {
  approve_text,
  gates_from,
  gates_html,
  undo_text
} from '../dashboard/gates.js'
import { orgs_of, read_org_along } from './orgs.js'
import { can } from '#root/src/can/can.js'

const DAYS = 14
const BATCH = 8
const PARENT = -2
const DAY_MS = 86_400_000
const WEEK_DAYS = 7
const WEEK = WEEK_DAYS * DAY_MS
const DATE_LENGTH = 10
const FOCUSED_MAX = 3
const CACHE_MS = 30_000

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
const unescape = text =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name])

const gzip_magic = Buffer.from('1f8b', 'hex')
const text_of = body =>
  (body.subarray(0, 2).equals(gzip_magic) ? gunzip_sync(body) : body).toString(
    'utf8'
  )

const ARTICLE =
  /<article\b[^>]*itemtype="\/sessions\/message"[^>]*>([\s\S]*?)<\/article>/g
const TIMESTAMP = /<span itemprop="timestamp">([^<]+)<\/span>/
const CONTENT = /<pre itemprop="content">([\s\S]*?)<\/pre>/

/** Messages in one session page: `{ ts, text }` in page order. */
const session_messages = html =>
  [...html.matchAll(ARTICLE)].flatMap(match => {
    const ts = match[1].match(TIMESTAMP)?.[1] ?? ''
    const content = match[1].match(CONTENT)?.[1] ?? ''
    return ts ? [{ ts, text: unescape(content) }] : []
  })

const slug_patterns = path => {
  const parts = path.split('/')
  const index = parts.at(-1) === 'index.md'
  const slug = index ? parts.at(PARENT) : parts.at(-1).replace(/\.md$/, '')
  return index ? [`${slug}/index.md`, `Projects/${slug}/`] : [`${slug}.md`]
}

const plan_paths_of = entries =>
  entries.filter(
    entry =>
      entry.path.endsWith('.md') && /^(?:Archive\/)?Projects\//.test(entry.path)
  )

/**
 * Sessions touching each plan, from session pages: one link per plan a
 * session's messages name.
 * @param {{ key: string, html: string }[]} pages
 * @param {string[]} plans vault-relative plan paths
 */
const session_touches = (pages, plans) => {
  const patterns = new Map(
    plans.map(path => [
      `vault/${path}`,
      slug_patterns(path).map(pattern => pattern.toLowerCase())
    ])
  )
  const touches = new Map()
  for (const page of pages) {
    const by_plan = new Map()
    for (const message of session_messages(page.html)) {
      const lower = message.text.toLowerCase()
      for (const [file, list] of patterns) {
        if (!list.some(pattern => lower.includes(pattern.toLowerCase())))
          continue
        const last = by_plan.get(file)
        if (!last || message.ts > last) by_plan.set(file, message.ts)
      }
    }
    if (!by_plan.size) continue
    touches.set(page.key, by_plan)
  }
  return touches
}

const start_of = now =>
  Date.parse(now.slice(0, DATE_LENGTH)) - (DAYS - 1) * DAY_MS

/**
 * Plan activity shaped like the local graph's: focused sessions only, a
 * 14-day sparkline, and the plans worked on together.
 * @param {Map<string, Map<string, string>>} touches session to plan to last time
 * @param {{ file: string, title: string }[]} plans
 * @param {string} now
 */
const activity_from = (touches, plans, now) => {
  const since = new Date(Date.parse(now) - WEEK).toISOString()
  const start = start_of(now)
  const titles = new Map(plans.map(plan => [plan.file, plan.title]))
  const focused = [...touches.values()].filter(
    by_plan => by_plan.size <= FOCUSED_MAX
  )
  /** @type {Map<string, { sessions: number, week: number, last: string, days: number[], together: { title: string, file: string, shared: number }[] }>} */
  const activity = new Map()
  const shared = new Map()
  for (const by_plan of focused)
    for (const [file, ts] of by_plan) {
      const entry = activity.get(file) ?? {
        sessions: 0,
        week: 0,
        last: '',
        days: Array(DAYS).fill(0),
        together: []
      }
      entry.sessions += 1
      if (ts >= since) entry.week += 1
      if (ts > entry.last) entry.last = ts
      const at = Math.floor(
        (Date.parse(ts.slice(0, DATE_LENGTH)) - start) / DAY_MS
      )
      if (at >= 0 && at < DAYS) entry.days[at] += 1
      activity.set(file, entry)
      for (const other of by_plan.keys()) {
        if (other === file) continue
        if (!shared.has(file)) shared.set(file, new Map())
        const map = shared.get(file)
        map.set(other, (map.get(other) ?? 0) + 1)
      }
    }

  for (const [file, entry] of activity)
    entry.together = [...(shared.get(file) ?? new Map())]
      .filter(([, n]) => n >= 2)
      .map(([other, n]) => ({
        file: other,
        title: titles.get(other) ?? other,
        shared: n
      }))
      .sort((a, b) => b.shared - a.shared || a.title.localeCompare(b.title))
      .slice(0, 3)

  return activity
}

const cache = new Map()

const session_pages = async (storage, owner, log) => {
  const prefix = `people/${owner}/vault/Sessions/`
  const { files = [] } = await storage.list(prefix).catch(() => ({ files: [] }))
  const chosen = files
    .filter(name => name.endsWith('.html.gz') && !name.includes('.writer-'))
    .sort()
  const signature = chosen.join('|')
  const hit = cache.get(owner)
  if (hit && hit.signature === signature && Date.now() - hit.at < CACHE_MS)
    return hit.pages
  const batches = []
  for (let at = 0; at < chosen.length; at += BATCH)
    batches.push(chosen.slice(at, at + BATCH))
  const load = name =>
    storage
      .get(`${prefix}${name}`)
      .catch(() => null)
      .then(found => (found ? { key: name, html: text_of(found.body) } : null))
  const pages = await batches.reduce(
    async (done, batch) => [
      ...(await done),
      ...(await Promise.all(batch.map(load))).filter(Boolean)
    ],
    Promise.resolve([])
  )
  cache.set(owner, { signature, at: Date.now(), pages })
  log?.(`dashboard sessions read: ${pages.length}`)
  return pages
}

const entries_for = async ({ storage, owner, door }) => {
  const entries = await door.entries()
  const sort_page = await door.note('Projects/graph-memory/clippings-sort.html')
  if (sort_page !== null)
    entries.push({
      path: 'Projects/graph-memory/clippings-sort.html',
      text: sort_page,
      changed: ''
    })
  return entries
}

/** The dashboard page for one person's vault. */
export const person_dashboard = async ({
  storage,
  owner,
  door,
  now = new Date().toISOString(),
  log
}) => {
  const entries = await entries_for({ storage, owner, door })
  const plans = plan_paths_of(entries)
  const pages = await session_pages(storage, owner, log)
  const touches = session_touches(
    pages,
    plans.map(plan => plan.path)
  )
  const titles = plans.map(plan => ({
    file: `vault/${plan.path}`,
    title: plan.text.match(/^# (.+)$/m)?.[1]?.trim() ?? plan.path
  }))
  const activity = activity_from(touches, titles, now)
  return render_dashboard(dashboard_from(entries, { activity, now }), now, {
    finished: finished_from(entries),
    waiting: waiting_from(entries)
  })
}

const ORG_PLAN = /^(?:[^/]+\/)*[^/]+\.md$/
const ORG_FILE = /^orgs\/(\+[^/]+)\/(Projects\/(?:[^/]+\/)*[^/]+\.md)$/

/**
 * The plans with gates in every org the person is in, each with the storage
 * key it saves to. A narrower `members.html` that leaves them out hides it.
 */
const org_plan_entries = async (storage, phone) => {
  const found = await Promise.all(
    (await orgs_of(storage, phone)).map(async name => {
      const folder = `orgs/${name}/Projects/`
      const listed = await storage.walk_meta(folder)
      const plans = await Promise.all(
        Object.keys(listed)
          .filter(file => ORG_PLAN.test(file))
          .map(async file => {
            const key = `${folder}${file}`
            const along = await read_org_along(storage, key)
            if (!along?.members.includes(phone)) return null
            const page = await storage.get(key)
            return (
              page && {
                key,
                path: `Projects/${file}`,
                text: text_of(page.body)
              }
            )
          })
      )
      return plans.filter(Boolean)
    })
  )
  return found.flat()
}

/** The gates markup for one person's vault and every org they are in. */
export const person_gates = async ({ door, storage, phone }) => {
  const own = gates_from(await door.entries())
  const orgs = storage && phone ? await org_plan_entries(storage, phone) : []
  const shared = orgs.flatMap(({ key, path, text }) =>
    gates_from([{ path, text }]).map(gate => ({ ...gate, file: key }))
  )
  return gates_html([...own, ...shared])
}

const not_found = () =>
  Object.assign(new Error('Gate not found'), { status: 404 })

/** An org plan the person may write, read fresh from storage. */
const org_plan = async (storage, owner, file) => {
  const org = await read_org_along(storage, file)
  if (!can({ phone: owner }, 'write', file, [], org)) throw not_found()
  const page = await storage.get(file)
  if (!page) throw not_found()
  return text_of(page.body)
}

const decide = async ({ storage, owner, door, body, approve }) => {
  const file = typeof body.file === 'string' ? body.file : ''
  const id = typeof body.id === 'string' ? body.id : ''
  const shared = ORG_FILE.test(file)
  if (!shared && !/^(?:Archive\/)?Projects\/[^/]+(?:\/[^/]+)*\.md$/.test(file))
    throw not_found()
  const text = shared
    ? await org_plan(storage, owner, file)
    : await door.note(file)
  if (text === null) throw not_found()
  const next = approve ? approve_text(text, id) : undo_text(text, id)
  await storage.put(shared ? file : `people/${owner}/vault/${file}`, next)
  door.changed()
}
/** Approve one gate in the person's plan and save it. */
export const person_approve_gate = args => decide({ ...args, approve: true })

/** Undo one approved gate in the person's plan and save it. */
export const person_undo_gate = args => decide({ ...args, approve: false })
