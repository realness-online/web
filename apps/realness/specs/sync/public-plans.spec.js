/**
 * v5: signed out, the plan list holds only plans shared with everyone. A plan
 * is shared by a `commons` read grant on `people/+A/rights.html`.
 */
import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { randomUUID as random_uuid } from 'node:crypto'
import { read_items } from '#root/lib/items.js'
import { disk } from '#root/src/can/disk.js'
import { members_html } from '#root/src/can/members.js'
import { store_of } from '#root/src/can/store.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { out_path } from '#root/lib/output.js'

const A = '+15555550100'
const B = '+15555550101'
const OUTSIDE = '+15555550102'
const dir = out_path(`public-plans-test-${random_uuid()}`)
const issuer = dev_issuer()
const storage = store_of(disk(dir))
let server
let base

before(async () => {
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const call = (method, path) => fetch(`${base}/${path}`, { method })

const plan = (phone, id, title) =>
  `---\nitemid: "/${phone}/plans/${id}"\n---\n\n# ${title}\n`

const grant = (phone, path) =>
  `<li itemscope itemtype="https://schema.org/DigitalDocumentPermission">
<data itemprop="grantee" value="commons"></data>
<a itemprop="permissionType" href="https://schema.org/ReadPermission">read</a>
<a itemprop="about" href="/${phone}/${path}">plan</a>
</li>`

const rights_page = (phone, ...grants) => `<ul>${grants.join('')}</ul>`

const titles = async () =>
  read_items(await (await call('GET', 'v1/vault/projects')).text(), 'plan')
    .map(item => item.title)
    .sort()

const network = phones =>
  storage.put(
    'orgs/+realness/members.html',
    members_html({
      name: '+realness',
      short: 'Realness',
      founder: { name: 'A', phone: phones[0] },
      members: phones.slice(1).map(phone => ({ name: '', phone }))
    })
  )

it('v5: signed out sees only the plan shared with everyone', async () => {
  await network([A])
  await storage.put(
    `people/${A}/vault/Projects/shared.md`,
    plan(A, 1, 'Shared')
  )
  await storage.put(
    `people/${A}/vault/Projects/private.md`,
    plan(A, 2, 'Private')
  )
  await storage.put(
    `people/${A}/rights.html`,
    rights_page(A, grant(A, 'vault/Projects/shared.md'))
  )
  assert.deepEqual(await titles(), ['Shared'])
})

it('v5: a grant for one plan covers no other plan', async () => {
  await storage.put(
    `people/${A}/vault/Projects/second.md`,
    plan(A, 3, 'Second')
  )
  await storage.put(
    `people/${A}/rights.html`,
    rights_page(A, grant(A, 'vault/Projects/second.md'))
  )
  assert.deepEqual(await titles(), ['Second'])
})

it('v5: a grant for a whole folder lists its plans', async () => {
  await storage.put(
    `people/${A}/rights.html`,
    rights_page(A, grant(A, 'vault/Projects/'))
  )
  assert.deepEqual(await titles(), ['Private', 'Second', 'Shared'])
})

it('v5: someone outside the network org is not listed, grant or not', async () => {
  await network([A])
  await storage.put(
    `people/${OUTSIDE}/vault/Projects/theirs.md`,
    plan(OUTSIDE, 4, 'Theirs')
  )
  await storage.put(
    `people/${OUTSIDE}/rights.html`,
    rights_page(OUTSIDE, grant(OUTSIDE, 'vault/Projects/'))
  )
  const seen = await titles()
  assert.ok(!seen.includes('Theirs'))
})

it('v5: a network member is listed once the page names them', async () => {
  await network([A, OUTSIDE])
  assert.ok((await titles()).includes('Theirs'))
})

it('v5: signed out still opens no other vault page', async () => {
  assert.equal((await call('GET', 'v1/vault/pages')).status, 404)
  assert.equal(
    (await call('GET', 'v1/vault/note?path=Projects/shared.md')).status,
    404
  )
  const open = await call('GET', 'v1/vault/projects')
  assert.equal(open.status, 200)
  assert.match(open.headers.get('cache-control') ?? '', /public/)
})
