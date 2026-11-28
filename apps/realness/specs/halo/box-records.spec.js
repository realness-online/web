import assert from 'node:assert/strict'
import {
  existsSync as exists_sync,
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'
import { out_path } from '#root/lib/output.js'
import { BoxStore } from '#root/src/halo/box.js'
import { NotFound } from '#root/src/halo/errors.js'

/**
 * A box store on a scratch volume, with `runc` that does nothing, so only the
 * records on disk move.
 * @param {import('node:test').TestContext} t
 */
const store_at = t => {
  mkdir_sync(out_path(), { recursive: true })
  const volume = mkdtemp_sync(out_path('box-records-'))
  t.after(() => rm_sync(volume, { recursive: true, force: true }))
  const store = new BoxStore({
    volume,
    template: '/none',
    runc: '/usr/bin/false'
  })
  /** @param {string} id @param {Record<string, unknown>} fields */
  const record = (id, fields = {}) => {
    mkdir_sync(join(volume, id), { recursive: true })
    write_file_sync(
      join(volume, id, 'actor.json'),
      JSON.stringify({
        id,
        state: 'stopped',
        created: new Date().toISOString(),
        dir: join(volume, id),
        ...fields
      })
    )
  }
  const stored = id =>
    JSON.parse(read_file_sync(join(volume, id, 'actor.json'), 'utf8'))
  return { store, volume, record, stored }
}

it('lists each actor with a record; a folder without one is incomplete', t => {
  const { store, volume, record } = store_at(t)
  record('a-000000000001')
  record('a-000000000002', { state: 'running' })
  mkdir_sync(join(volume, 'a-0000000000ff'))
  mkdir_sync(join(volume, 'not-minted'))
  assert.deepEqual(
    store
      .list()
      .map(r => r.id)
      .sort(),
    ['a-000000000001', 'a-000000000002']
  )
  assert.deepEqual(store.incomplete(), ['a-0000000000ff'])
})

it('a running record whose process is gone reads as stopped', t => {
  const { store, record } = store_at(t)
  record('a-000000000001', { state: 'running', pid: 2 ** 22 + 1 })
  record('a-000000000002', { state: 'running' })
  assert.equal(store.get('a-000000000001').state, 'stopped')
  assert.deepEqual(
    store.live_actors().map(r => r.id),
    ['a-000000000002']
  )
})

it('an unknown or malformed id is not found', t => {
  const { store } = store_at(t)
  assert.throws(() => store.get('a-000000000009'), NotFound)
  assert.throws(() => store.get('../etc'), NotFound)
})

it('a missing volume lists nothing', () => {
  const store = new BoxStore({
    volume: out_path('no-such-volume'),
    template: ''
  })
  assert.deepEqual(store.list(), [])
  assert.deepEqual(store.incomplete(), [])
  assert.equal(store.free_bytes(), Infinity)
})

it('touch records activity now', async t => {
  const { store, record, stored } = store_at(t)
  record('a-000000000001', { last_activity: '2020-01-01T00:00:00.000Z' })
  await store.touch('a-000000000001')
  assert.ok(
    Date.parse(stored('a-000000000001').last_activity) >
      Date.parse('2026-01-01')
  )
})

it('park closes the store and reopen opens it', async t => {
  const { store } = store_at(t)
  assert.deepEqual(await store.park(), { ok: true })
  assert.equal(store.closed, true)
  store.reopen()
  assert.equal(store.closed, false)
})

it('park refuses while a running actor is busy, and stays open', async t => {
  const { store, record } = store_at(t)
  record('a-000000000001', { state: 'running' })
  store.busy.set('a-000000000001', new Set(['turn:1']))
  const parked = await store.park()
  assert.equal(parked.ok, false)
  assert.match(parked.reason, /a-000000000001 is busy/)
  assert.equal(store.closed, false)
})

it('sweep removes an incomplete folder, and skips one still being created', async t => {
  const { store, volume } = store_at(t)
  mkdir_sync(join(volume, 'a-0000000000fe'))
  mkdir_sync(join(volume, 'a-0000000000ff'))
  store.creating.add('a-0000000000fe')
  const done = await store.sweep()
  assert.deepEqual(done, [{ id: 'a-0000000000ff', step: 'remove' }])
  assert.equal(exists_sync(join(volume, 'a-0000000000ff')), false)
  assert.equal(exists_sync(join(volume, 'a-0000000000fe')), true)
})

it('sweep leaves fresh, busy, and ownerless actors alone', async t => {
  const { store, record } = store_at(t)
  record('a-000000000001', { owner: '+1' })
  record('a-000000000002', {
    owner: '+1',
    last_activity: '2020-01-01T00:00:00Z'
  })
  record('a-000000000003', { last_activity: '2020-01-01T00:00:00Z' })
  store.busy.set('a-000000000002', new Set(['turn:1']))
  assert.deepEqual(await store.sweep(), [])
})

it('sweep exports a stopped actor long unused, then removes it', async t => {
  const { store, volume, record } = store_at(t)
  record('a-000000000001', {
    owner: '+1',
    last_activity: '2020-01-01T00:00:00Z'
  })
  mkdir_sync(join(volume, 'a-000000000001', 'realness'))
  const done = await store.sweep()
  assert.deepEqual(done, [{ id: 'a-000000000001', step: 'export' }])
  assert.equal(exists_sync(join(volume, 'a-000000000001')), false)
  assert.equal(store.exports().length, 1)
})
