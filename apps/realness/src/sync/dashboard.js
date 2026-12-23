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
import { graph_dashboard } from './dashboard-graph.js'
import { plan_patterns, session_rows } from './session-store.js'

const DAYS = 14
const gzip_magic = Buffer.from('1f8b', 'hex')
const DAY_MS = 86_400_000
const WEEK_DAYS = 7
const WEEK = WEEK_DAYS * DAY_MS
const DATE_LENGTH = 10
const FOCUSED_MAX = 3

const text_of = body =>
  (body.subarray(0, 2).equals(gzip_magic) ? gunzip_sync(body) : body).toString(
    'utf8'
  )

const plan_paths_of = entries =>
  entries.filter(
    entry =>
      entry.path.endsWith('.md') && /^(?:Archive\/)?Projects\//.test(entry.path)
  )

/**
 * Sessions touching each plan, from session pages: one link per plan a
 * session's messages name.
 * @param {Map<string, { hits: { ts: string, tokens: string[] }[] }>} rows session tokens
 * @param {string[]} plans vault-relative plan paths
 */
const session_touches = (rows, plans) => {
  const patterns = new Map(
    plans.map(path => [
      `vault/${path}`,
      plan_patterns(path).map(pattern => pattern.toLowerCase())
    ])
  )
  const touches = new Map()
  for (const [name, { hits }] of rows) {
    const by_plan = new Map()
    for (const { ts, tokens } of hits)
      for (const [file, list] of patterns) {
        if (
          !tokens.some(token => list.some(pattern => token.includes(pattern)))
        )
          continue
        const last = by_plan.get(file)
        if (!last || ts > last) by_plan.set(file, ts)
      }

    if (by_plan.size) touches.set(name, by_plan)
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
export const activity_from = (touches, plans, now) => {
  const since = new Date(Date.parse(now) - WEEK).toISOString()
  const start = start_of(now)
  const titles = new Map(plans.map(plan => [plan.file, plan.title]))
  const root_of = file =>
    file.match(/Projects\/([^/]+?)(?:\.md)?(?:\/|$)/)?.[1] ?? file
  const focused = [...touches.values()].filter(
    by_plan => new Set([...by_plan.keys()].map(root_of)).size <= FOCUSED_MAX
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

/**
 * Org plans the person may open, from the same list the Work view reads.
 * Plans already in their own vault are left out.
 */
const shared_plans = async ({ storage, owner, own, plan_list, log }) => {
  if (!storage) return []
  if (!plan_list) return org_plan_entries(storage, owner)
  let rows
  try {
    rows = await plan_list.plans_for(owner)
  } catch (error) {
    log?.(`dashboard plan list: ${error.message}`)
    return org_plan_entries(storage, owner)
  }
  const mine = new Set(
    own
      .map(entry => entry.text?.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1]?.trim())
      .filter(Boolean)
  )
  const found = await Promise.all(
    rows
      .filter(row => row.source === 'org' && !mine.has(row.itemid))
      .map(async row => {
        const page = await storage.get(row.path)
        return (
          page && {
            key: row.path,
            path: row.path.replace(/^orgs\/[^/]+\//, ''),
            text: text_of(page.body)
          }
        )
      })
  )
  return found.filter(Boolean)
}

/** The dashboard page for one person's vault. */
export const person_dashboard = async ({
  storage,
  owner,
  door,
  graphs = null,
  plans: plan_list = null,
  now = new Date().toISOString(),
  log
}) => {
  const own = await entries_for({ storage, owner, door })
  const shared = await shared_plans({ storage, owner, own, plan_list, log })
  const entries = [
    ...own,
    ...shared.map(({ path, text }) => ({ path, text, changed: '' }))
  ]
  const plans = plan_paths_of(entries)
  const titles = plans.map(plan => ({
    file: `vault/${plan.path}`,
    title: plan.text.match(/^# (.+)$/m)?.[1]?.trim() ?? plan.path
  }))
  const from_graph = await graph_dashboard({ graphs, owner, log })
  let touches = from_graph?.touches
  if (!touches) {
    const rows = await session_rows({ storage, owner, log })
    touches = session_touches(
      rows,
      plans.map(plan => plan.path)
    )
  }
  if (from_graph && shared.length) {
    const rows = await session_rows({ storage, owner, log })
    const org_touches = session_touches(
      rows,
      shared.map(plan => plan.path)
    )
    for (const [name, by_plan] of org_touches) touches.set(name, by_plan)
  }
  const activity = activity_from(touches, titles, now)
  return render_dashboard(
    dashboard_from(entries, {
      activity,
      linked: from_graph?.linked,
      sources: from_graph?.sources,
      now
    }),
    now,
    {
      finished: finished_from(entries),
      waiting: waiting_from(entries)
    }
  )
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
