/**
 * k4: a cloud change reaches the actor at turn start. The pull reads the
 * owner's hash page, so only the folders that moved travel; a file the actor
 * changed stays, and a file the cloud deleted goes.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { actor_client } from '#root/src/harness/actor.js'
import { refresh_actor, refresh_vault } from '#root/src/harness/refresh.js'
import { return_files } from '#root/src/harness/return.js'
import { own_versions, write_start_copy } from '#root/src/harness/start-copy.js'
import { issue_harness_pass } from '#root/src/sign-on/node/recovery-pass.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'

const secret = 'actor-sync-test-secret-at-least-thirty-two-bytes'
const phone = '+14155550123'
const id = 'a-abcdef123456'

const setup = async () => {
  const directory = new URL(
    `../../../../artifacts/realness/actor-refresh-${randomUUID()}/`,
    import.meta.url
  ).pathname
  const root = join(directory, 'actor')
  const state = join(directory, 'actor-state')
  await mkdir(join(root, 'vault/Projects'), { recursive: true })
  await mkdir(state, { recursive: true })
  await writeFile(join(root, 'vault/Projects/plan.md'), 'old\n')
  await writeFile(join(root, 'vault/Projects/gone.md'), 'old\n')
  await write_start_copy(root, state)
  const storage = store_of(disk(join(directory, 'storage')), {
    marks: true,
    wait: 600_000
  })
  await storage.put(`people/${phone}/vault/Projects/plan.md`, 'old\n')
  await storage.put(`people/${phone}/vault/Projects/gone.md`, 'old\n')
  await storage.rebuild(phone)
  const server = sync_service({
    storage,
    rights: rights(storage),
    halo_pass_secret: secret,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${server.address().port}`
  const issue = async () => issue_harness_pass({ phone, id }, secret)
  return { directory, root, state, storage, server, url, issue }
}

it('an actor pulls the cloud folders that moved, and drops a cloud delete', async () => {
  const { directory, root, state, storage, server, url, issue } = await setup()
  try {
    await storage.put(`people/${phone}/vault/Projects/plan.md`, 'new\n')
    await storage.delete(`people/${phone}/vault/Projects/gone.md`)
    await storage.rebuild(phone)
    await writeFile(join(root, 'vault/Projects/mine.md'), 'actor work\n')
    const { store } = await actor_client({ url, issue, state })
    const report = await refresh_vault({ root, state, store })
    assert.deepEqual(report.pulled, ['vault/Projects/plan.md'])
    assert.deepEqual(report.deleted, ['vault/Projects/gone.md'])
    assert.equal(
      await readFile(join(root, 'vault/Projects/plan.md'), 'utf8'),
      'new\n'
    )
    assert.equal(
      await readFile(join(root, 'vault/Projects/mine.md'), 'utf8'),
      'actor work\n'
    )
    assert.equal((await own_versions(root)).has('vault/Projects/mine.md'), true)
    const second = await refresh_vault({ root, state, store })
    assert.deepEqual(second.pulled, [])
    assert.deepEqual(second.deleted, [])
  } finally {
    await new Promise(done => server.close(done))
    await rm(directory, { recursive: true, force: true })
  }
})

it('an actor keeps its own change to a file the cloud moved', async () => {
  const { directory, root, state, storage, server, url, issue } = await setup()
  try {
    await writeFile(join(root, 'vault/Projects/plan.md'), 'actor work\n')
    await storage.put(`people/${phone}/vault/Projects/plan.md`, 'cloud work\n')
    await storage.rebuild(phone)
    const { store } = await actor_client({ url, issue, state })
    const report = await refresh_vault({ root, state, store })
    assert.deepEqual(report.kept, ['vault/Projects/plan.md'])
    assert.equal(
      await readFile(join(root, 'vault/Projects/plan.md'), 'utf8'),
      'actor work\n'
    )
  } finally {
    await new Promise(done => server.close(done))
    await rm(directory, { recursive: true, force: true })
  }
})

it('a lost start copy never sends untouched files home as new', async () => {
  const { directory, root, state, storage, server, url, issue } = await setup()
  try {
    await rm(join(state, 'start-copy.html'))
    await storage.put(`people/${phone}/vault/Projects/added.md`, 'cloud\n')
    await storage.rebuild(phone)
    const { store } = await actor_client({ url, issue, state })
    const refreshed = await refresh_vault({ root, state, store }).then(
      () => 'ran',
      () => 'refused'
    )
    /** @type {string[]} */
    const sent = []
    const returned = await return_files({
      root,
      state,
      store: { hand_back: async path => void sent.push(path) }
    }).then(
      () => 'ran',
      () => 'refused'
    )
    assert.deepEqual(sent, [])
    assert.deepEqual([refreshed, returned], ['refused', 'refused'])
  } finally {
    await new Promise(done => server.close(done))
    await rm(directory, { recursive: true, force: true })
  }
})

it('the turn-start pull asks the owner URL and the actor pass', async () => {
  const { directory, root, state, storage, server, url, issue } = await setup()
  try {
    await storage.put(`people/${phone}/vault/Projects/plan.md`, 'new\n')
    await storage.rebuild(phone)
    const report = await refresh_actor({
      root,
      state,
      url: async () => url,
      issue
    })
    assert.deepEqual(report.pulled, ['vault/Projects/plan.md'])
  } finally {
    await new Promise(done => server.close(done))
    await rm(directory, { recursive: true, force: true })
  }
})
