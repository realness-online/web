import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import editLog from './index.js'
import { logPath, openLog, sha } from './log.js'

const harness = fileURLToPath(new URL('../../..', import.meta.url))
const base = join(harness, 'artifacts', `edit-log-test-${process.pid}`)

/** A scratch folder that counts as a harness root, so its state stays inside it. */
const scratch = name => {
  const root = join(base, name)
  mkdirSync(join(root, '.pi/agent'), { recursive: true })
  mkdirSync(join(root, 'work'), { recursive: true })
  return root
}

const body = (root, name, text) => {
  const path = join(root, name)
  writeFileSync(path, text)
  return path
}

const make_pi = () => {
  const events = {}
  editLog(/** @type {any} */ ({ on: (name, handler) => (events[name] = handler) }))
  return events
}

const make_ctx = (root, { session = 'session-1', notify } = {}) => {
  const notes = []
  return {
    notes,
    cwd: root,
    sessionManager: { getSessionFile: () => session },
    ui: { notify: notify ?? ((text, level) => notes.push({ text, level })) }
  }
}

const edit = (ctx, path, overrides = {}) => {
  ctx.events.tool_result(
    {
      isError: false,
      toolName: 'edit',
      toolCallId: 'call-1',
      input: { path },
      ...overrides
    },
    ctx
  )
}

const logged = root => openLog(logPath(root))

const rows = root => {
  const db = logged(root)
  try {
    return /** @type {any[]} */ (db.prepare('SELECT * FROM edit ORDER BY id').all())
  } finally {
    db.close()
  }
}

const prepare = name => {
  const root = scratch(name)
  const events = make_pi()
  const ctx = Object.assign(make_ctx(root), { events })
  return { root, events, ctx }
}

test.after(() => rmSync(base, { recursive: true, force: true }))

test('a successful edit is logged with its sha, session, turn, and tool', () => {
  const { root, events, ctx } = prepare('edit')
  const path = body(root, 'a.js', 'one\n')
  events.turn_start({ turnIndex: 3 })
  edit(ctx, 'a.js')
  const [row] = rows(root)
  assert.equal(row.path, path)
  assert.equal(row.session, 'session-1')
  assert.equal(row.turn, 3)
  assert.equal(row.tool, 'edit')
  assert.equal(row.tool_call, 'call-1')
  assert.equal(row.sha, sha(readFileSync(path)))
  assert.match(row.ts, /^\d{4}-\d\d-\d\dT/)
})

test('an at-prefixed path is resolved, and write is logged as write', () => {
  const { root, events, ctx } = prepare('at-path')
  const path = body(root, 'b.js', 'two\n')
  edit(ctx, '@b.js', { toolName: 'write', toolCallId: 'call-2' })
  const [row] = rows(root)
  assert.equal(row.path, path)
  assert.equal(row.tool, 'write')
})

test('a failed edit, another tool, and a missing path are all left alone', () => {
  const { root, events, ctx } = prepare('ignored')
  body(root, 'c.js', 'three\n')
  edit(ctx, 'c.js', { isError: true })
  edit(ctx, 'c.js', { toolName: 'read' })
  edit(ctx, 'c.js', { input: {} })
  assert.equal(rows(root).length, 0)
})

test('a path that is gone is logged without a sha', () => {
  const { root, events, ctx } = prepare('gone')
  edit(ctx, 'never-existed.js')
  const [row] = rows(root)
  assert.equal(row.sha, null)
})

test('a formatter change is settled after the agent stops, and cleared', () => {
  const { root, events, ctx } = prepare('settle')
  const path = body(root, 'd.js', 'before\n')
  edit(ctx, 'd.js')
  writeFileSync(path, 'after the formatter\n')
  events.session_shutdown({}, ctx)
  const all = rows(root)
  assert.deepEqual(
    all.map(row => row.tool),
    ['edit', 'settle']
  )
  assert.equal(all[1].path, path)
  assert.notEqual(all[1].sha, all[0].sha)
  assert.equal(all[1].tool_call, '')
  events.session_shutdown({}, ctx)
  assert.equal(rows(root).length, 2)
})

test('a touched file the formatter left alone is not settled', () => {
  const { root, events, ctx } = prepare('settle-unchanged')
  body(root, 'e.js', 'same\n')
  edit(ctx, 'e.js')
  events.session_shutdown({}, ctx)
  assert.deepEqual(
    rows(root).map(row => row.tool),
    ['edit']
  )
})

test('a stop with nothing touched is quiet, and an outside cwd starts nothing', async () => {
  const { events, ctx } = prepare('quiet')
  events.agent_end({}, ctx)
  const outside = make_ctx(join(base, 'outside'))
  mkdirSync(outside.cwd, { recursive: true })
  await events.agent_start({}, outside)
  assert.deepEqual(outside.notes, [])
})

test('a bad harness manifest is reported instead of thrown', () => {
  const root = join(base, 'bad-manifest')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'package.json'), 'not json')
  const events = make_pi()
  const ctx = Object.assign(make_ctx(root), { events })
  edit(ctx, 'x.js')
  assert.equal(ctx.notes.length, 1)
  assert.match(ctx.notes[0].text, /^edit-log: /)
  assert.equal(ctx.notes[0].level, 'warning')
})
