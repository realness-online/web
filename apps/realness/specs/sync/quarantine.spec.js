/**
 * k3: every file an actor returns waits in quarantine, listed on the waiting
 * page. The vault itself changes only when the person writes.
 */
import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, it } from 'node:test'
import { read_items } from '#root/lib/items.js'
import { out_path } from '#root/lib/output.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { issue_harness_pass } from '#root/src/sign-on/node/recovery-pass.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { WAITING_PAGE } from '#root/src/sync/quarantine.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'

const secret = 'quarantine-test-secret-at-least-thirty-two-bytes!'
const issuer = dev_issuer()
const phone = '+15555550100'
const id = 'a-0123456789ab'
const dir = out_path(`quarantine-test-${random_uuid()}`)
let storage
let server
let url

before(async () => {
  await mkdir(dir, { recursive: true })
  storage = store_of(disk(join(dir, 'bucket')))
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    halo_pass_secret: secret,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  await new Promise(done => server.close(done))
  await rm(dir, { recursive: true, force: true })
})

const actor = {
  authorization: `Bearer ${issue_harness_pass({ phone, id }, secret)}`
}
const person = { authorization: `Bearer ${issuer.token(phone)}` }
const call = (method, path, headers, body) =>
  fetch(`${url}/${path}`, { method, headers, body })
const text_at = async key =>
  (await storage.get(key))?.body.toString('utf8') ?? null
const waiting = async () =>
  read_items(
    (await text_at(`people/${phone}/quarantine/${WAITING_PAGE}`)) ?? '',
    'change'
  )

it('an actor write waits in quarantine, and the vault stays as it was', async () => {
  const note = `people/${phone}/vault/Projects/n.md`
  const saved = await call('PUT', note, person, 'mine\n')
  assert.equal(saved.status, 200)
  const version = saved.headers.get('etag')
  const returned = await call(
    'PUT',
    note,
    { ...actor, 'if-match': version },
    'theirs\n'
  )
  assert.equal(returned.status, 202)
  assert.equal(await text_at(note), 'mine\n')
  assert.equal(
    await text_at(`people/${phone}/quarantine/${id}/vault/Projects/n.md`),
    'theirs\n'
  )
  const [change] = await waiting()
  assert.equal(change.path, 'vault/Projects/n.md')
  assert.equal(change.action, 'write')
  assert.equal(change.actor, id)
  assert.equal(`"${change.base}"`, version)
})

it('a4: a chat write of markdown goes straight to the vault', async () => {
  const note = `people/${phone}/vault/Projects/chat.md`
  const saved = await call(
    'PUT',
    note,
    { ...person, 'x-realness-from': 'chat' },
    'plan\n'
  )
  assert.equal(saved.status, 200)
  assert.equal(await text_at(note), 'plan\n')
})

it('a4: a chat write of a script waits in quarantine, listed for the person', async () => {
  const script = `people/${phone}/vault/Projects/a/run.sh`
  const held = await call(
    'PUT',
    script,
    { ...person, 'x-realness-from': 'chat' },
    'echo hi\n'
  )
  assert.equal(held.status, 202)
  assert.equal(await text_at(script), null)
  assert.equal(
    await text_at(`people/${phone}/quarantine/chat/vault/Projects/a/run.sh`),
    'echo hi\n'
  )
  const [change] = await waiting()
  assert.equal(change.path, 'vault/Projects/a/run.sh')
  assert.equal(change.actor, 'chat')
})

it('a4: the person writing a script themselves still writes it', async () => {
  const script = `people/${phone}/vault/Projects/a/own.sh`
  assert.equal((await call('PUT', script, person, 'echo\n')).status, 200)
})

const decide = (verdict, change, headers = person) =>
  call(
    'POST',
    `v1/quarantine/${verdict}`,
    { ...headers, 'content-type': 'application/json' },
    JSON.stringify({ path: change.path, at: change.at })
  )

it('a5: the person approves a waiting script, and it lands in the vault', async () => {
  const script = `people/${phone}/vault/Projects/b/go.sh`
  await call(
    'PUT',
    script,
    { ...person, 'x-realness-from': 'chat' },
    'echo go\n'
  )
  const change = (await waiting()).find(
    item => item.path === 'vault/Projects/b/go.sh'
  )
  assert.equal((await decide('approve', change, actor)).status, 401)
  assert.equal((await decide('approve', change)).status, 200)
  assert.equal(await text_at(script), 'echo go\n')
  assert.equal(
    await text_at(`people/${phone}/quarantine/chat/vault/Projects/b/go.sh`),
    null
  )
  assert.equal(
    (await waiting()).some(
      item => item.path === change.path && item.at === change.at
    ),
    false
  )
  assert.equal((await decide('approve', change)).status, 404)
})

it('a5: the person reads their Waiting page and a held file', async () => {
  await call(
    'PUT',
    `people/${phone}/vault/Projects/c/see.sh`,
    { ...person, 'x-realness-from': 'chat' },
    'echo see\n'
  )
  const page = await call(
    'GET',
    `v1/people/${phone}/quarantine/${WAITING_PAGE}`,
    person
  )
  assert.equal(page.status, 200)
  const held = await call(
    'GET',
    `v1/people/${phone}/quarantine/chat/vault/Projects/c/see.sh`,
    person
  )
  assert.equal(await held.text(), 'echo see\n')
})

it('a5: the person rejects a waiting script; the vault never sees it', async () => {
  const script = `people/${phone}/vault/Projects/b/no.sh`
  await call(
    'PUT',
    script,
    { ...person, 'x-realness-from': 'chat' },
    'echo no\n'
  )
  const change = (await waiting()).find(
    item => item.path === 'vault/Projects/b/no.sh'
  )
  assert.equal((await decide('reject', change)).status, 200)
  assert.equal(await text_at(script), null)
  assert.equal(
    await text_at(`people/${phone}/quarantine/chat/vault/Projects/b/no.sh`),
    null
  )
  const trashed = Object.keys(await storage.walk(`trash/people/${phone}/`))
  assert.ok(
    trashed.some(name => name.endsWith('no.sh')),
    trashed.join()
  )
})

it("a box chat session goes straight into its owner's Sessions", async () => {
  const session = `people/${phone}/vault/Sessions/2026-12-18T21-41-16-283Z_a1.html.gz`
  const saved = await call('PUT', session, actor, 'session')
  assert.equal(saved.status, 200)
  assert.equal(await text_at(session), 'session')
  assert.equal(
    (await waiting()).some(
      item => item.path === 'vault/Sessions/2026-12-18T21-41-16-283Z_a1.html.gz'
    ),
    false
  )
})

it('an actor page outside Sessions still waits in quarantine', async () => {
  const other = `people/${phone}/vault/Sessions/notes.md`
  const held = await call('PUT', other, actor, '# note\n')
  assert.equal(held.status, 202)
  assert.equal(await text_at(other), null)
})

it('an actor delete is listed, and the file stays', async () => {
  const note = `people/${phone}/vault/keep.md`
  await call('PUT', note, person, 'kept\n')
  assert.equal((await call('DELETE', note, actor)).status, 202)
  assert.equal(await text_at(note), 'kept\n')
  const [change] = await waiting()
  assert.equal(change.action, 'delete')
  assert.equal(change.held, 'nothing kept')
})

it('a person writes straight into the vault, with nothing waiting', async () => {
  const before_count = (await waiting()).length
  const note = `people/${phone}/vault/direct.md`
  assert.equal((await call('PUT', note, person, 'direct\n')).status, 200)
  assert.equal(await text_at(note), 'direct\n')
  assert.equal((await waiting()).length, before_count)
})
