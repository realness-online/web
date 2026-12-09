import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cap_of,
  local_of,
  long_cache_saved,
  marked_at,
  meters_from,
  starts_from,
  weighted,
  week_of
} from '../../prewalk/taken.js'

test('a turn is weighted as the cap counts it', () => {
  assert.equal(weighted({ input: 100, output: 50, cache_read: 1000, cache_write: 40 }), 300)
})

test('prewalk takes a session at its first log entry', () => {
  const entry = (session, at) =>
    `<article itemscope><span itemprop="session">${session}</span><time itemprop="at" datetime="${at}"></time></article>`
  const starts = starts_from(entry('s1', '2026-11-20T02:00:00Z') + entry('s1', '2026-11-20T01:00:00Z'))
  assert.equal(starts.get('s1'), Date.parse('2026-11-20T01:00:00Z'))
})

test('a session page marks when prewalk took it', () => {
  const html =
    '<article itemscope itemtype="/sessions/custom" itemid="/sessions/s1/a"><span itemprop="customType">prewalk</span><div itemprop="data" itemscope></div><span itemprop="timestamp">2026-11-25T01:00:00.000Z</span></article>'
  assert.equal(marked_at(html), Date.parse('2026-11-25T01:00:00.000Z'))
  assert.equal(marked_at('<main></main>'), 0)
})

test('a session page gives back its weekly meter marks', () => {
  const html =
    '<article itemscope itemtype="/sessions/custom" itemid="/sessions/s1/b"><span itemprop="customType">cap-meter</span><div itemprop="data" itemscope><span itemprop="billing">sub</span><data itemprop="used" value="0.42"></data><data itemprop="reset" value="1795000000"></data></div><span itemprop="timestamp">2026-11-25T01:00:00.000Z</span></article>'
  assert.deepEqual(meters_from(html), [
    { at: Date.parse('2026-11-25T01:00:00.000Z'), billing: 'sub', used: 0.42, reset: '1795000000' }
  ])
})

test('a reset adds a second meter to the week', () => {
  assert.equal(cap_of({ a: 1, b: 0.2 }), 1.2)
})

test('a week starts when the cap resets, Tuesday 10 am Pacific', () => {
  assert.equal(week_of(local_of(Date.parse('2026-11-24T17:59:00Z'))), '2026-11-17')
  assert.equal(week_of(local_of(Date.parse('2026-11-24T18:00:00Z'))), '2026-11-24')
})

const usage = ({ input = 2, output = 100, read = 4000, write = 1000 } = {}) =>
  `<div itemprop="usage" itemscope><data itemprop="input" value="${input}"></data><data itemprop="output" value="${output}"></data><data itemprop="cacheRead" value="${read}"></data><data itemprop="cacheWrite" value="${write}"></data><div itemprop="cost" itemscope></div></div>`

const turn = ({ model, at, provider = 'anthropic', tokens }) =>
  `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">${at}</span><span itemprop="provider">${provider}</span><span itemprop="model">${model}</span>${usage(tokens)}</article>`

const custom = (type, at, body = '') =>
  `<article itemscope itemtype="/sessions/custom"><span itemprop="customType">${type}</span><div itemprop="data" itemscope>${body}</div><span itemprop="timestamp">${at}</span></article>`

const meter = (at, { billing = 'sub', used = '0.42', reset = 'r1' } = {}) =>
  custom(
    'cap-meter',
    at,
    `<span itemprop="billing">${billing}</span><data itemprop="used" value="${used}"></data><data itemprop="reset" value="${reset}"></data>`
  )

const pruned = at =>
  `<article itemscope itemtype="/sessions/context_edit"><span itemprop="timestamp">${at}</span><p>output pruned</p></article>`

const code = 'await Promise.all([tools.read({ path: "a" }), tools.bash({ command: "ls" })])'
const codemode = `<span itemprop="name">codemode</span><div itemprop="arguments" itemscope><pre itemprop="code">${code}</pre></div>`

test('a week counts prewalk against other cheap work, credits, cold turns, prunes, and gaps', async t => {
  const { mkdirSync, rmSync, writeFileSync, readFileSync } = await import('node:fs')
  const { gzipSync } = await import('node:zlib')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { taken } = await import('../../prewalk/taken.js')

  const dir = fileURLToPath(new URL('../../../../artifacts/', import.meta.url)) + `taken-${process.pid}`
  const sessions = join(dir, 'Sessions')
  mkdirSync(sessions, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const log = `<article itemscope><span itemprop="session">s1</span><time datetime="2026-11-24T19:00:00Z"></time></article>`
  writeFileSync(join(dir, 'escalations.html'), log)

  writeFileSync(
    join(sessions, '2026-11-24T17-00-00-000Z_s0.html'),
    turn({ model: 'claude-opus-5-5', at: '2026-11-24T17:00:00.000Z', tokens: { input: 2, read: 4000, write: 1000 } })
  )

  const s1 = [
    custom(
      'session-gap',
      '2026-11-24T18:30:00.000Z',
      'This session continues 2026-11-24T17-00-00-000Z_s0, at the plan.'
    ),
    meter('2026-11-24T18:20:00.000Z'),
    turn({
      model: 'claude-opus-5-5',
      at: '2026-11-24T18:31:00.000Z',
      tokens: { input: 10, output: 5, read: 100, write: 20 }
    }),
    pruned('2026-11-24T18:35:00.000Z'),
    `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">2026-11-24T18:41:00.000Z</span><span itemprop="provider">anthropic</span><span itemprop="model">claude-opus-5-5</span>${usage({ input: 2, output: 100, read: 0, write: 90000 })}${codemode}</article>`,
    custom('prewalk', '2026-11-24T19:00:00.000Z'),
    turn({ model: 'deepseek-chat', provider: 'deepseek', at: '2026-11-24T18:45:00.000Z' }),
    turn({ model: 'deepseek-chat', provider: 'deepseek', at: '2026-11-24T19:30:00.000Z' }),
    meter('2026-11-24T18:50:00.000Z', { billing: 'credits', used: '0.9' }),
    turn({ model: 'claude-sonnet-5', at: '2026-11-24T18:51:00.000Z' })
  ].join('')
  writeFileSync(join(sessions, '2026-11-24T18-30-00-000Z_s1.html'), s1)

  writeFileSync(
    join(sessions, '2026-11-24T20-00-00-000Z_s2.html.gz'),
    gzipSync(turn({ model: 'claude-sonnet-5', at: '2026-11-24T20:00:00.000Z' }))
  )
  writeFileSync(
    join(sessions, '2026-11-01T00-00-00-000Z_old.html'),
    turn({ model: 'claude-opus-5-5', at: '2026-11-01T00:00:00.000Z' })
  )

  const weeks = taken('2026-11-20', { sessions, log: join(dir, 'escalations.html') })
  const key = week_of(local_of(Date.parse('2026-11-24T18:31:00.000Z')))
  const week = weeks[key]
  assert.equal(Object.keys(weeks).length, 2)
  assert.equal(weeks[week_of(local_of(Date.parse('2026-11-24T17:00:00.000Z')))].turns, 1)
  assert.equal(week.turns, 6)
  assert.equal(week.gaps, 1)
  assert.equal(week.prunes, 1)
  assert.equal(week.highs.r1, 0.42)
  assert.equal(week.cold_turns, 1)
  assert.equal(week.cold_writes, 90000)
  assert.equal(week.anthropic_turns, 3)
  assert.equal(week.credits, weighted({ input: 2, output: 100, cache_read: 4000, cache_write: 1000 }))
  assert.equal(week.prewalk, weighted({ input: 2, output: 100, cache_read: 4000, cache_write: 1000 }))
  assert.equal(week.other, weighted({ input: 2, output: 100, cache_read: 4000, cache_write: 1000 }))
  assert.equal(week.saved_prewalk, week.prewalk)
  assert.equal(week.calls, 1)
  assert.equal(week.codemode, 1)
  assert.equal(week.saved_codemode, weighted({ input: 2, output: 100, cache_read: 0, cache_write: 90000 }))
  assert.equal(week.saved_gap, Math.max(0, 1.25 * 5002 - 10 - 1.25 * 20))
  assert.equal(readFileSync(join(sessions, '2026-11-01T00-00-00-000Z_old.html'), 'utf8').includes('usage'), true)
})

test('the one-hour cache saves a warm read after a pause, less its dearer writes', () => {
  const turn = { cache_read: 1000, cache_write: 100, cold: false }
  assert.equal(long_cache_saved(turn, 10 * 60_000), 1150 - 75)
  assert.equal(long_cache_saved(turn, 60_000), -75)
  assert.equal(long_cache_saved(turn, 90 * 60_000), -75)
  assert.equal(long_cache_saved({ ...turn, cold: true }, 10 * 60_000), -75)
})

test('a week counts switch rewrites and each upset hand-back once', async t => {
  const { mkdirSync, rmSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { taken } = await import('../../prewalk/taken.js')

  const dir = fileURLToPath(new URL('../../../../artifacts/', import.meta.url)) + `switch-${process.pid}`
  const sessions = join(dir, 'Sessions')
  mkdirSync(sessions, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'escalations.html'), '')

  const upset = (node, at) =>
    `<article itemscope itemtype="/sessions/custom"><span itemprop="customType">prewalk</span><div itemprop="data" itemscope><span itemprop="kind">escalation</span><span itemprop="node">${node}</span><span itemprop="reason">Scott is upset</span></div><span itemprop="timestamp">${at}</span></article>`
  writeFileSync(
    join(sessions, '2026-11-24T19-00-00-000Z_s3.html'),
    [
      turn({ model: 'claude-opus-5-5', at: '2026-11-24T19:00:00.000Z' }),
      turn({ model: 'deepseek-chat', provider: 'deepseek', at: '2026-11-24T19:05:00.000Z' }),
      upset('a1', '2026-11-24T19:09:00.100Z'),
      upset('a2', '2026-11-24T19:09:00.200Z'),
      turn({ model: 'claude-opus-5-5', at: '2026-11-24T19:10:00.000Z', tokens: { write: 8000 } }),
      turn({ model: 'claude-opus-5-5', at: '2026-11-24T19:11:00.000Z', tokens: { write: 500 } })
    ].join('')
  )

  const week = Object.values(taken('2026-11-20', { sessions, log: join(dir, 'escalations.html') }))[0]
  assert.equal(week.switch_writes, 1.25 * 8000)
  assert.equal(week.upset, 1)
})
