/**
 * s1: pause and bandwidth controls on the Mac. The pacer spreads transfers so
 * they stay under the chosen rate, and the HTML page keeps the limit.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile as read_file, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import {
  control_path,
  load_limit,
  pacer,
  paced_store,
  read_limit,
  save_limit
} from '#root/src/files/controls.js'

it('the bandwidth page holds the limit as HTML', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'controls-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal(await load_limit(dir), 0)
  await save_limit(dir, 64)
  assert.match(await read_file(control_path(dir), 'utf8'), /sync-limit/)
  assert.equal(read_limit(await read_file(control_path(dir), 'utf8')), 64)
  assert.equal(await load_limit(dir), 64)
  await save_limit(dir, 0)
  assert.equal(await load_limit(dir), 0)
})

it('the pacer waits for the bytes it moves at the chosen rate', async () => {
  const waits = []
  let clock = 0
  const pace = pacer({
    kib: 1,
    now: () => clock,
    wait: async ms => {
      waits.push(ms)
      clock += ms
    }
  })
  await pace(1024)
  await pace(1024)
  assert.deepEqual(waits, [1000, 1000])
})

it('a paced store waits for put bytes and get bytes', async () => {
  const waits = []
  let clock = 0
  const base = {
    async put() {
      return 'v1'
    },
    async get() {
      return { body: Buffer.alloc(512) }
    }
  }
  const store = paced_store(base, {
    kib: 1,
    now: () => clock,
    wait: async ms => {
      waits.push(ms)
      clock += ms
    }
  })
  assert.equal(await store.put('a', Buffer.alloc(1024)), 'v1')
  assert.equal((await store.get('a')).body.length, 512)
  assert.deepEqual(waits, [1000, 500])
})

it('a zero limit leaves transfers unthrottled', async () => {
  const waits = []
  const base = {
    async put() {
      return 'v1'
    },
    async get() {
      return null
    }
  }
  const store = paced_store(base, {
    kib: 0,
    wait: async ms => waits.push(ms)
  })
  assert.equal(await store.put('a', Buffer.alloc(100)), 'v1')
  await store.get('a')
  assert.deepEqual(waits, [])
})
