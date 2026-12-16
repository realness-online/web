/**
 * t1: a delete sticks. An old copy that comes back from the cloud after the
 * Mac deleted its file is removed again, and an old local copy the cloud no
 * longer has stays gone. The 30-day trash keeps the bytes.
 */
import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { members_html } from '#root/src/can/members.js'
import { store_of } from '#root/src/can/store.js'
import { client } from '#root/src/files/client.js'
import { two_way } from '#root/src/files/two-way.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { out_path } from '#root/lib/output.js'

const PHONE = '+15555550100'
const base = `people/${PHONE}/`
const root = out_path(`tombstone-${random_uuid()}/`)
const issuer = dev_issuer()
const storage = store_of(disk(join(root, 'bucket')))
let server
let url

before(async () => {
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  server.close()
  await rm(root, { recursive: true, force: true })
})

const mac = async t => {
  const dir = out_path(`tombstone-mac-${random_uuid()}`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'harness')
  const store = store_of(disk(join(dir, 'store')))
  await mkdir(join(root, 'vault'), { recursive: true })
  const record = join(dir, 'state/sync-record.json')
  const sync = () => two_way({ root, store, phone: PHONE, record })
  const put = async (path, text) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await write_file(join(root, path), text)
  }
  return { root, store, record, sync, put }
}

it('t1: a vault file deleted on the Mac stays gone when an old cloud copy returns', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'old\n')
  await run.sync()
  await rm(join(run.root, 'vault/note.md'))
  const gone = await run.sync()
  assert.deepEqual(gone.deleted, ['vault/note.md'])
  assert.equal(await run.store.get(`${base}vault/note.md`), null)
  await run.store.put(`${base}vault/note.md`, Buffer.from('old\n'))
  await rm(run.record)
  for (let round = 0; round < 2; round++) {
    await run.sync()
    assert.equal(await run.store.get(`${base}vault/note.md`), null)
    await assert.rejects(read_file(join(run.root, 'vault/note.md')))
  }
})

it('t1: an org file deleted in the cloud stays gone when an old local copy returns', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.put('orgs/+family/note.md', 'old\n')
  await run.sync()
  await run.store.delete('orgs/+family/note.md')
  const gone = await run.sync()
  assert.deepEqual(gone.deleted, ['orgs/+family/note.md'])
  await run.put('orgs/+family/note.md', 'old\n')
  await rm(run.record)
  for (let round = 0; round < 2; round++) {
    await run.sync()
    await assert.rejects(read_file(join(run.root, 'orgs/+family/note.md')))
    assert.equal(await run.store.get('orgs/+family/note.md'), null)
  }
})

it('t1: an org file deleted on the Mac stays gone when an old cloud copy returns', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.put('orgs/+family/note.md', 'old\n')
  await run.sync()
  await rm(join(run.root, 'orgs/+family/note.md'))
  await run.sync()
  await run.store.put('orgs/+family/note.md', Buffer.from('old\n'))
  await rm(run.record)
  for (let round = 0; round < 2; round++) {
    await run.sync()
    assert.equal(await run.store.get('orgs/+family/note.md'), null)
    await assert.rejects(read_file(join(run.root, 'orgs/+family/note.md')))
  }
})

it('t1: a harness file deleted on the Mac stays gone when an old cloud copy returns', async t => {
  const dir = out_path(`tombstone-client-${random_uuid()}/`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const folder = join(dir, 'files')
  const state = join(dir, 'state')
  await mkdir(folder, { recursive: true })
  await write_file(join(folder, 'note.md'), 'old\n')
  const a = client({
    url,
    token: issuer.token(PHONE),
    state,
    trash: join(dir, 'trash')
  })
  await a.sync(folder, 'can://~/tomb-client/', { state })
  await rm(join(folder, 'note.md'))
  await a.sync(folder, 'can://~/tomb-client/', { state, deletes: 'all' })
  const trashed = Object.keys(await storage.walk(`trash/people/${PHONE}/`))
  assert.ok(trashed.some(name => name.endsWith('note.md')))
  await storage.put(`${base}tomb-client/note.md`, Buffer.from('old\n'))
  for (const name of await readdir(join(state, 'sync')))
    if (name.endsWith('.json')) await rm(join(state, 'sync', name))
  for (let round = 0; round < 2; round++) {
    await a.sync(folder, 'can://~/tomb-client/', { state, deletes: 'all' })
    assert.equal(await storage.get(`${base}tomb-client/note.md`), null)
    await assert.rejects(read_file(join(folder, 'note.md')))
  }
})

it('t1: a harness file deleted in the cloud stays gone when an old local copy returns', async t => {
  const dir = out_path(`tombstone-cloud-${random_uuid()}/`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const folder = join(dir, 'files')
  const state = join(dir, 'state')
  await mkdir(folder, { recursive: true })
  await write_file(join(folder, 'note.md'), 'old\n')
  const a = client({
    url,
    token: issuer.token(PHONE),
    state,
    trash: join(dir, 'trash')
  })
  await a.sync(folder, 'can://~/tomb-cloud/', { state, deletes: 'all' })
  await a.rm('can://~/tomb-cloud/note.md')
  await a.sync(folder, 'can://~/tomb-cloud/', { state, deletes: 'all' })
  await write_file(join(folder, 'note.md'), 'old\n')
  for (const name of await readdir(join(state, 'sync')))
    if (name.endsWith('.json')) await rm(join(state, 'sync', name))
  for (let round = 0; round < 2; round++) {
    await a.sync(folder, 'can://~/tomb-cloud/', { state, deletes: 'all' })
    await assert.rejects(read_file(join(folder, 'note.md')))
    assert.equal(await storage.get(`${base}tomb-cloud/note.md`), null)
  }
})
