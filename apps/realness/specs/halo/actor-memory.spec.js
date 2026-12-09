import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join } from 'node:path'
import { ActorStore, ACTOR_MIB } from '#root/src/halo/actors.js'
import { out_path } from '#root/lib/output.js'
import { BOX_MIB } from '#root/src/halo/box.js'

const seed_for = (t, record_mib) => {
  mkdir_sync(out_path('actor-memory-tests'), { recursive: true })
  const root = mkdtemp_sync(join(out_path('actor-memory-tests'), 'seed-'))
  t.after(() => rm_sync(root, { recursive: true, force: true }))
  const template = join(root, 'template.ext4')
  write_file_sync(template, 'template')
  const seed_dir = join(root, 'seed')
  mkdir_sync(seed_dir)
  write_file_sync(join(seed_dir, 'state'), '')
  const store = {
    seed_dir,
    template,
    kernel: '/opt/fc/vmlinux-6.1.155',
    firecracker_version: 'Firecracker v1.17.0',
    vcpus: 2,
    mib: ACTOR_MIB
  }
  store.cheap_fingerprint = ActorStore.prototype.cheap_fingerprint.bind(store)
  const current = store.cheap_fingerprint()
  const record = { ...current }
  if (record_mib === undefined) delete record.mem_size_mib
  else record.mem_size_mib = record_mib
  write_file_sync(join(seed_dir, 'seed.json'), JSON.stringify(record))
  return ActorStore.prototype.seed_status.call(store)
}

it('a1: actors default to 1 GiB, sized for pi and plan scripts, not models', () => {
  assert.equal(ACTOR_MIB, 1024)
})

it('local boxes default to 4 GiB, room for the poster recipe at 3.3 GB', () => {
  assert.equal(BOX_MIB, 4096)
})

it('a seed snapshotted at another memory size is rebuilt', t => {
  const status = seed_for(t, 512)
  assert.equal(status.matches, false)
  assert.deepEqual(status.mismatches, [`mem_size_mib: 512 != ${ACTOR_MIB}`])
})

it('a seed from before memory was fingerprinted is rebuilt', t => {
  assert.equal(seed_for(t, undefined).matches, false)
})

it('a seed at the configured memory size is reused', t => {
  assert.equal(seed_for(t, ACTOR_MIB).matches, true)
})

it('a seed from before the model disk existed is rebuilt', t => {
  const root = mkdtemp_sync(join(out_path('actor-memory-tests'), 'models-'))
  t.after(() => rm_sync(root, { recursive: true, force: true }))
  const seed_dir = join(root, 'seed')
  mkdir_sync(seed_dir)
  write_file_sync(join(seed_dir, 'state'), '')
  const models = join(root, 'models.ext4')
  write_file_sync(models, 'models')
  const store = {
    seed_dir,
    template: models,
    kernel: '/opt/fc/vmlinux-6.1.155',
    firecracker_version: 'Firecracker v1.17.0',
    vcpus: 2,
    mib: ACTOR_MIB,
    models: null
  }
  store.cheap_fingerprint = ActorStore.prototype.cheap_fingerprint.bind(store)
  write_file_sync(
    join(seed_dir, 'seed.json'),
    JSON.stringify(store.cheap_fingerprint())
  )
  store.models = models
  assert.deepEqual(ActorStore.prototype.seed_status.call(store).mismatches, [
    'models_size: 0 != 6'
  ])
})
