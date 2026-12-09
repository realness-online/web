/**
 * s1: a person mints a key that ends in days and reaches named folders;
 * the key works as a caller; the person lists keys and removes one.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { after, before, it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'

const issuer = dev_issuer()
const phone = '+14155550123'
const other = '+14155550199'
const dir = new URL(
  `../../../../artifacts/realness/person-key-${randomUUID()}/`,
  import.meta.url
).pathname
const storage = disk(dir)
const secret = 'person-key-server-secret-at-least-thirty-two-bytes'
let server
let url

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put(`people/${phone}/vault/note.md`, 'private')
  await storage.put(`people/${phone}/work/site/page.html`, 'public')
  await storage.put('rights.html', `<a href="tel:${phone}">Owner</a>`)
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
  server.closeAllConnections()
  await new Promise(done => server.close(done))
  await rm(dir, { recursive: true, force: true })
})

const as_person = (who = phone) => ({
  authorization: `Bearer ${issuer.token(who)}`,
  'content-type': 'application/json'
})

const mint = (body, who = phone) =>
  fetch(`${url}/v1/person-keys`, {
    method: 'POST',
    headers: as_person(who),
    body: JSON.stringify(body)
  })

const listed = (who = phone) =>
  fetch(`${url}/v1/person-keys`, { headers: as_person(who) }).then(response =>
    response.json()
  )

it('a person mints a key that ends in days and names its folders', async () => {
  const response = await mint({ days: 7, paths: ['vault'] })
  assert.equal(response.status, 200)
  const { key_id, key, exp } = await response.json()
  assert.match(key_id, /^k-[a-f0-9]{12}$/)
  assert.equal(typeof key, 'string')
  assert.equal(exp > Date.now() / 1000 + 6 * 86_400, true)
  const keys = await listed()
  assert.deepEqual(
    keys.keys.map(each => each.key_id),
    [key_id]
  )
})

it('the key reads only its folders, and cannot write', async () => {
  const { key } = await mint({ days: 7, paths: ['vault'] }).then(r => r.json())
  const header = { authorization: `Bearer ${key}` }
  assert.equal(
    await (
      await fetch(`${url}/people/${phone}/vault/note.md`, { headers: header })
    ).text(),
    'private'
  )
  assert.equal(
    (
      await fetch(`${url}/people/${phone}/work/site/page.html`, {
        headers: header
      })
    ).status,
    403
  )
  assert.equal(
    (
      await fetch(`${url}/people/${phone}/vault/note.md`, {
        method: 'PUT',
        headers: header,
        body: 'changed'
      })
    ).status,
    403
  )
  assert.equal(
    (
      await fetch(`${url}/people/${other}/vault/note.md`, {
        headers: header
      })
    ).status,
    403
  )
})

it('a key that names the wrong days or folders is refused', async () => {
  assert.equal((await mint({ days: 400, paths: ['vault'] })).status, 400)
  assert.equal((await mint({ days: 7, paths: [] })).status, 400)
  assert.equal((await mint({ days: 7, paths: ['../etc'] })).status, 400)
  const { key } = await mint({ days: 7, paths: ['vault'] }).then(r => r.json())
  const with_key = await fetch(`${url}/v1/person-keys`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ days: 7, paths: ['vault'] })
  })
  assert.equal(with_key.status, 401)
})

it('a removed key stops working, and leaves the list', async () => {
  const { key, key_id } = await mint({ days: 7, paths: ['vault'] }).then(r =>
    r.json()
  )
  const gone = await fetch(`${url}/v1/person-keys/${key_id}`, {
    method: 'DELETE',
    headers: as_person()
  })
  assert.equal(gone.status, 200)
  assert.equal(
    (
      await fetch(`${url}/people/${phone}/vault/note.md`, {
        headers: { authorization: `Bearer ${key}` }
      })
    ).status,
    401
  )
  assert.deepEqual(
    (await listed()).keys.map(each => each.key_id).includes(key_id),
    false
  )
})
