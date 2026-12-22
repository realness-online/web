import {
  existsSync as exists_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { item_html, read_items } from '#root/lib/items.js'
import { PREVIEW_LINK } from '../files/preview-styles.js'
import { open_plans } from './plans.js'

const DAYS = 14
const DAY_MS = 86_400_000
const WEEK_DAYS = 7
const WEEK = WEEK_DAYS * DAY_MS
const DATE_LENGTH = 10
const FOCUSED_MAX = 3
const FOCUSED = 'SELECT value FROM json_each(?)'

/**
 * @param {import("node:sqlite").DatabaseSync} db
 * @returns {string} JSON array of session ids
 */
const focused_sessions = db => {
  const roots = new Map()
  for (const row of /** @type {{ from_id: string, file: string }[]} */ (
    db
      .prepare(
        "SELECT l.from_id, p.file FROM graph_link l JOIN graph_node p ON p.id = l.to_id WHERE l.kind = 'touched' AND p.kind = 'plan'"
      )
      .all()
  )) {
    const root =
      row.file.match(/Projects\/([^/]+?)(?:\.md)?(?:\/|$)/)?.[1] ?? row.file
    if (!roots.has(row.from_id)) roots.set(row.from_id, new Set())
    roots.get(row.from_id).add(root)
  }
  return JSON.stringify(
    [...roots].filter(([, set]) => set.size <= FOCUSED_MAX).map(([id]) => id)
  )
}

/**
 * What the graph knows of each plan: the sessions that touched it, and the
 * plans those same sessions touched. A session that touched more than 3
 * plans is a sweep: it says nothing about any one plan, so only focused
 * sessions count.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} now ISO time
 * @returns {Map<string, { sessions: number, week: number, last: string, days: number[], together: { title: string, file: string, shared: number }[] }>} by plan file
 */
export const plan_activity = (db, now) => {
  const since = new Date(Date.parse(now) - WEEK).toISOString()
  const focused = focused_sessions(db)
  const touched =
    /** @type {{ file: string, sessions: number, last: string, week: number }[]} */ (
      db
        .prepare(
          `SELECT p.file, count(*) AS sessions, max(l.ts) AS last, sum(l.ts >= ?) AS week
      FROM graph_link l JOIN graph_node p ON p.id = l.to_id
      WHERE l.kind = 'touched' AND p.kind = 'plan' AND l.from_id IN (${FOCUSED}) GROUP BY p.id`
        )
        .all(since, focused)
    )
  const pairs = db.prepare(
    `SELECT other.label AS title, other.file, count(DISTINCT a.from_id) AS shared
    FROM graph_node p
    JOIN graph_link a ON a.to_id = p.id AND a.kind = 'touched'
    JOIN graph_link b ON b.from_id = a.from_id AND b.kind = 'touched' AND b.to_id != p.id
    JOIN graph_node other ON other.id = b.to_id AND other.kind = 'plan'
    WHERE p.file = ? AND a.from_id IN (${FOCUSED}) GROUP BY other.id HAVING shared >= 2 ORDER BY shared DESC, other.label LIMIT 3`
  )
  const daily = db.prepare(
    `SELECT substr(l.ts, 1, 10) AS day, count(DISTINCT l.from_id) AS n
    FROM graph_link l JOIN graph_node p ON p.id = l.to_id
    WHERE l.kind = 'touched' AND p.file = ? AND l.ts >= ? AND l.from_id IN (${FOCUSED}) GROUP BY day`
  )
  const start = Date.parse(now.slice(0, DATE_LENGTH)) - (DAYS - 1) * DAY_MS
  const days_of = file => {
    const counts = new Map(
      /** @type {{ day: string, n: number }[]} */ (
        daily.all(file, new Date(start).toISOString(), focused)
      ).map(row => [row.day, row.n])
    )
    return Array.from(
      { length: DAYS },
      (_, i) =>
        counts.get(
          new Date(start + i * DAY_MS).toISOString().slice(0, DATE_LENGTH)
        ) ?? 0
    )
  }
  return new Map(
    touched.map(row => [
      row.file,
      {
        sessions: row.sessions,
        week: row.week,
        last: row.last,
        days: days_of(row.file),
        together:
          /** @type {{ title: string, file: string, shared: number }[]} */ (
            pairs.all(row.file, focused)
          ).map(pair => ({ ...pair }))
      }
    ])
  )
}

const start_of = now =>
  Date.parse(now.slice(0, DATE_LENGTH)) - (DAYS - 1) * DAY_MS
const day_of = (start, i) =>
  new Date(start + i * DAY_MS).toISOString().slice(0, DATE_LENGTH)

/**
 * Plan activity as house HTML items: one `/plan-activity` per plan, one
 * `/plan-day` per day with sessions, one `/plan-together` per shared plan.
 * @param {ReturnType<typeof plan_activity>} activity
 * @param {string} now ISO time
 * @param {Map<string, string>} [itemids] plan file to itemid
 */
export const render_activity = (activity, now, itemids = new Map()) => {
  const start = start_of(now)
  const items = []
  for (const [plan, data] of activity) {
    items.push(
      item_html('plan-activity', {
        plan,
        itemid: itemids.get(plan) ?? '',
        last: data.last,
        sessions: data.sessions,
        week: data.week,
        updated: now
      })
    )
    data.days.forEach((sessions, i) => {
      if (!sessions) return
      items.push(
        item_html('plan-day', { plan, date: day_of(start, i), sessions })
      )
    })
    for (const other of data.together)
      items.push(
        item_html('plan-together', {
          plan,
          file: other.file,
          title: other.title,
          shared: other.shared
        })
      )
  }
  return `<!doctype html>
<html lang="en" itemid="/+16282281824/pages/activity" itemscope itemtype="https://schema.org/WebPage">
<head>${PREVIEW_LINK}<meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Plan activity</title></head>
<body><main>
<h1 itemprop="headline">Plan activity</h1>
<section itemprop="articleBody">
${items.join('')}</section>
</main></body>
</html>
`
}

/**
 * Read activity items back into the shape `plan_activity` returns.
 * @param {string} html
 * @param {string} now ISO time, sets the 14-day window
 */
export const read_activity = (html, now) => {
  const start = start_of(now)
  const days = new Map(
    Array.from({ length: DAYS }, (_, i) => [day_of(start, i), i])
  )
  /** @type {Map<string, { sessions: number, week: number, last: string, days: number[], together: { title: string, file: string, shared: number }[] }>} */
  const out = new Map()
  for (const row of read_items(html, 'plan-activity'))
    out.set(row.plan, {
      sessions: Number(row.sessions),
      week: Number(row.week),
      last: row.last,
      days: Array(DAYS).fill(0),
      together: []
    })
  for (const row of read_items(html, 'plan-day')) {
    const data = out.get(row.plan)
    const at = days.get(row.date)
    if (data && at !== undefined) data.days[at] = Number(row.sessions)
  }
  for (const row of read_items(html, 'plan-together'))
    out.get(row.plan)?.together.push({
      title: row.title,
      file: row.file,
      shared: Number(row.shared)
    })
  return out
}

/**
 * Write the activity page from the graph index.
 * @param {string} root
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} [now]
 * @returns {string} the page path written
 */
export const write_activity = (root, db, now = new Date().toISOString()) => {
  const out = join(root, 'vault/Areas/Realness/pages/activity.html')
  const activity = plan_activity(db, now)
  const itemids = new Map(
    open_plans(root).map(plan => [plan.file, plan.itemid])
  )
  write_file_sync(out, render_activity(activity, now, itemids))
  return out
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === file_url_to_path(import.meta.url)
) {
  const root = resolve(
    file_url_to_path(new URL('../../../../', import.meta.url))
  )
  const out_at = process.argv.indexOf('--out')
  const index = join(root, '.pi/agent/memory.db')
  const db = exists_sync(index)
    ? new DatabaseSync(index, { readOnly: true })
    : undefined
  const now = new Date().toISOString()
  if (out_at > 0) {
    const activity = db ? plan_activity(db, now) : new Map()
    const itemids = new Map(
      open_plans(root).map(plan => [plan.file, plan.itemid])
    )
    write_file_sync(
      resolve(process.argv[out_at + 1]),
      render_activity(activity, now, itemids)
    )
  } else if (db) {
    const out = write_activity(root, db, now)
    process.stderr.write(`activity written to ${relative(root, out)}\n`)
  }
}
