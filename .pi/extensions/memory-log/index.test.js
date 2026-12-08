import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { due, group_sizes, log_line, write_once } from './index.js'

const scratch = () => {
  const base = fileURLToPath(new URL('../../../artifacts/memory', import.meta.url))
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, 'memory-log-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('sums memory by program name', () => {
  const sizes = group_sizes(
    '  2048 /Applications/Ghostty.app/Contents/MacOS/ghostty\n 1024 node\n 1024 /usr/local/bin/node\n 512 Safari'
  )
  assert.deepEqual(sizes, { ghostty: 2, pi: 0, node: 2 })
})

test('writes one line with free memory and each group', () => {
  const line = log_line(
    new Date('2026-12-08T10:00:00Z'),
    { free: 1000.4, total: 16384 },
    { ghostty: 2, pi: 0, node: 2 }
  )
  assert.equal(line, '2026-12-08T10:00:00.000Z free=1000/16384MB ghostty=2MB pi=0MB node=2MB\n')
})

test('a second window inside the minute writes nothing', async () => {
  const file = join(scratch(), 'memory.log')
  await write_once(file)
  await write_once(file)
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1)
  const old = new Date(Date.now() - 61_000)
  utimesSync(file, old, old)
  assert.equal(await due(file, Date.now()), true)
  await write_once(file)
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2)
})
