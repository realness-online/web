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
import { held_commons } from '#root/src/sync/server.js'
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
    commons_ms: 0,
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
  `---\nitemid: "/${phone}/projects/${id}"\n---\n\n# ${title}\n`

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

it('v6: signed in sees own plans marked, and others shared with commons', async () => {
  await network([A, B])
  await storage.put(`people/${B}/vault/Projects/own.md`, plan(B, 5, 'Own'))
  await storage.put(
    `people/${A}/rights.html`,
    rights_page(A, grant(A, 'vault/Projects/shared.md'))
  )
  const response = await fetch(`${base}/v1/vault/projects`, {
    headers: { authorization: `Bearer ${issuer.token(B)}` }
  })
  assert.equal(response.status, 200)
  const listed = read_items(await response.text(), 'plan').map(item => [
    item.title,
    item.source,
    item.commons
  ])
  assert.deepEqual(listed.sort(), [
    ['Shared', 'commons', 'true'],
    ['own', 'mine', 'false']
  ])
})

it('v6: an own plan shared with commons is listed once, marked commons', async () => {
  const response = await fetch(`${base}/v1/vault/projects`, {
    headers: { authorization: `Bearer ${issuer.token(A)}` }
  })
  const shared = read_items(await response.text(), 'plan').filter(
    item => item.path === 'Projects/shared.md' || /shared\.md$/.test(item.path)
  )
  assert.deepEqual(
    shared.map(item => [item.source, item.commons]),
    [['mine', 'true']]
  )
})

it('c1: an org plan shared with commons is listed and opens signed out', async () => {
  const key = 'orgs/+realness/Projects/org-plan.md'
  const hidden = 'orgs/+realness/Projects/org-private.md'
  await storage.put(key, plan(A, 6, 'Org plan'))
  await storage.put(hidden, plan(A, 7, 'Org private'))
  const open = itemid =>
    call('GET', `v1/vault/item?itemid=${encodeURIComponent(itemid)}`)
  assert.ok(!(await titles()).includes('Org plan'))
  assert.equal((await open(`/${A}/projects/6`)).status, 404)
  await storage.put(
    'orgs/+realness/rights.html',
    rights_page('+realness', grant('+realness', 'Projects/org-plan.md'))
  )
  const seen = await titles()
  assert.ok(seen.includes('Org plan'))
  assert.ok(!seen.includes('Org private'))
  assert.equal((await open(`/${A}/projects/6`)).status, 200)
  assert.equal((await open(`/${A}/projects/7`)).status, 404)
})

it('c1: an org plan shows the image beside it', async () => {
  await storage.put('orgs/+realness/Projects/chart.svg', '<svg/>')
  await storage.put(
    'orgs/+realness/rights.html',
    rights_page(
      '+realness',
      grant('+realness', 'Projects/org-plan.md'),
      grant('+realness', 'Projects/chart.svg')
    )
  )
  const image = await call(
    'GET',
    `v1/vault/attachment?itemid=${encodeURIComponent(`/${A}/projects/6`)}&name=chart.svg`
  )
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/svg+xml')
  assert.equal(await image.text(), '<svg/>')
})

it('c2: holds the shared plans a moment, so a list ask walks no member twice', async () => {
  let walks = 0
  const counting = {
    grants: async owner => {
      walks += 1
      return await rights(storage).grants(owner)
    }
  }
  const held = held_commons(storage, counting, 60_000)
  await held()
  const first = walks
  assert.ok(first > 0)
  await held()
  assert.equal(walks, first, 'a hold means no second walk')
  await held_commons(storage, counting, 0)()
  assert.ok(walks > first, 'a hold of no time walks the members again')
})
