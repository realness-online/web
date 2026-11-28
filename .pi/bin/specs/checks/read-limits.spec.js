import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flag_of, week_of } from '../../checks/read-limits.js'

const read = (extra = '') =>
  `</span><div itemprop="arguments" itemscope><span itemprop="path">a.js</span>${extra}</div></div>`

test('a read with a limit is not flagged', () => {
  assert.equal(
    flag_of('read', read('<data itemprop="offset" value="1"></data><data itemprop="limit" value="40"></data>')),
    null
  )
})

test('a read taken whole is flagged', () => {
  assert.equal(flag_of('read', read('<data itemprop="limit" value="null"></data>')), 'whole file')
  assert.equal(flag_of('read', read()), 'whole file')
})

test('a cat call is flagged where a command starts', () => {
  const bash = command => `<pre itemprop="command">${command}</pre>`
  assert.equal(flag_of('bash', bash('cat a.js')), 'cat')
  assert.equal(flag_of('bash', bash('cd app; cat a.js')), 'cat')
  assert.equal(flag_of('bash', bash('rg "cat" src')), null)
  assert.equal(flag_of('bash', bash('npm run cat')), null)
})

test('other tools are not flagged', () => {
  assert.equal(flag_of('grep', read()), null)
})

test('weeks start on Tuesday, Pacific', () => {
  assert.equal(week_of(new Date('2026-11-17T12:00:00.000Z')), '2026-11-17')
  assert.equal(week_of(new Date('2026-11-16T20:00:00.000Z')), '2026-11-10')
})

const turn = (at, ...calls) =>
  `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">${at}</span>${calls.join('')}</article>`

const read_call = (extra = '') =>
  `<span itemprop="name">read</span><div itemprop="arguments" itemscope>${extra}</div></div>`

const bash_call = command =>
  `<span itemprop="name">bash</span><div itemprop="arguments" itemscope><pre itemprop="command">${command}</pre></div></div>`

test('a week counts whole-file reads and cat calls, and skips pages before since', async t => {
  const { mkdirSync, rmSync, writeFileSync } = await import('node:fs')
  const { gzipSync } = await import('node:zlib')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { counted } = await import('../../checks/read-limits.js')

  const dir = fileURLToPath(new URL('../../../../artifacts/', import.meta.url)) + `read-limits-${process.pid}`
  mkdirSync(dir, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const at = '2026-11-24T18:30:00.000Z'
  writeFileSync(
    join(dir, '2026-11-24T18-30-00-000Z_s1.html'),
    turn(
      at,
      read_call('<data itemprop="offset" value="1"></data><data itemprop="limit" value="40"></data>'),
      read_call(),
      bash_call('cd app; cat a.js'),
      bash_call('rg "cat" src')
    )
  )
  writeFileSync(join(dir, '2026-11-24T19-00-00-000Z_s2.html.gz'), gzipSync(turn(at, bash_call('cat b.js'))))
  writeFileSync(join(dir, '2026-11-24T20-00-00-000Z_s3.html'), turn('', read_call()))
  writeFileSync(join(dir, '2026-11-01T20-00-00-000Z_old.html'), turn(at, read_call()))
  writeFileSync(join(dir, 'notes.txt'), 'not a page')

  const weeks = counted('2026-11-20', dir)
  const [week, calls] = Object.entries(weeks)[0]
  assert.equal(week, week_of(new Date(Date.parse(at) - 8 * 3_600_000)))
  assert.deepEqual(calls, { calls: 5, reads: 2, whole: 1, cat: 2 })
  assert.equal(Object.keys(weeks).length, 1)
})
