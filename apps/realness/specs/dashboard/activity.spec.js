import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { read_items } from '#root/lib/items.js'
import {
  plan_activity,
  read_activity,
  render_activity,
  write_activity
} from '../../src/dashboard/activity.js'

const NOW = '2026-12-16T12:00:00Z'

const graph = () => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE graph_node (id, kind, label, file); CREATE TABLE graph_link (from_id, to_id, kind, label, ts)'
  )
  const plan = db.prepare("INSERT INTO graph_node VALUES (?, 'plan', ?, ?)")
  plan.run('p1', 'Blog', 'vault/Projects/blog.md')
  plan.run('p2', 'Theme', 'vault/Projects/theme.md')
  plan.run('p3', 'Taxes', 'vault/Projects/taxes.md')
  plan.run('p4', 'Garden', 'vault/Projects/garden.md')
  const touch = db.prepare(
    "INSERT INTO graph_link VALUES (?, ?, 'touched', '', ?)"
  )
  touch.run('s1', 'p1', '2026-12-15T10:00:00Z')
  touch.run('s1', 'p2', '2026-12-15T10:00:00Z')
  touch.run('s2', 'p1', '2026-12-01T10:00:00Z')
  touch.run('s2', 'p2', '2026-12-01T10:00:00Z')
  for (const p of ['p1', 'p2', 'p3', 'p4'])
    touch.run('s3', p, '2026-12-16T10:00:00Z')
  touch.run('s4', 'p3', '2026-12-16T09:00:00Z')
  return db
}

test('activity read back from its page matches the query', () => {
  const activity = plan_activity(graph(), NOW)
  const html = render_activity(
    activity,
    NOW,
    new Map([['vault/Projects/blog.md', '/+1/projects/1']])
  )
  assert.deepEqual(read_activity(html, NOW), activity)
  assert.equal(read_items(html, 'plan-activity')[0].itemid, '/+1/projects/1')
  assert.equal(read_items(html, 'plan-activity').length, activity.size)
})

test('write_activity writes the page a session end updates', () => {
  const root = mkdtempSync(join(tmpdir(), 'activity-'))
  try {
    mkdirSync(join(root, 'vault/Areas/Realness/pages'), { recursive: true })
    const out = write_activity(root, graph(), NOW)
    assert.equal(out, join(root, 'vault/Areas/Realness/pages/activity.html'))
    const html = readFileSync(out, 'utf8')
    assert.deepEqual(read_activity(html, NOW), plan_activity(graph(), NOW))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a day outside the window does not fill a bar', () => {
  const activity = plan_activity(graph(), NOW)
  const html = render_activity(activity, NOW)
  const later = read_activity(html, '2027-01-20T12:00:00Z')
  assert.deepEqual(later.get('vault/Projects/blog.md').days, Array(14).fill(0))
})

test('a plan and its sub-plans count as one plan for the sweep rule', () => {
  const db = graph()
  const plan = db.prepare("INSERT INTO graph_node VALUES (?, 'plan', ?, ?)")
  plan.run('q1', 'Poster', 'vault/Projects/poster/index.md')
  plan.run('q2', 'Poster 1', 'vault/Projects/poster/poster-1/index.md')
  plan.run('q3', 'Poster 2', 'vault/Projects/poster/poster-2/index.md')
  plan.run('q4', 'Poster 3', 'vault/Projects/poster/poster-3/index.md')
  const touch = db.prepare(
    "INSERT INTO graph_link VALUES (?, ?, 'touched', '', ?)"
  )
  for (const p of ['q1', 'q2', 'q3', 'q4', 'p1'])
    touch.run('s5', p, '2026-12-16T11:00:00Z')
  const activity = plan_activity(db, NOW)
  assert.equal(activity.get('vault/Projects/poster/index.md').sessions, 1)
  assert.equal(activity.has('vault/Projects/garden.md'), false)
})
