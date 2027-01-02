/**
 * w1: with no Mac folder, sync serves each person's vault from storage. A
 * reader sees their own vault and hears their own changes, never another's.
 */
import { read_item, read_items } from '#root/lib/items.js'
import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { request } from 'node:http'
import { randomUUID as random_uuid } from 'node:crypto'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { out_path } from '#root/lib/output.js'
import { members_html } from '#root/src/can/members.js'
import { issue_harness_pass } from '#root/src/sign-on/node/recovery-pass.js'

const A = '+15555550100'
const B = '+15555550101'
const dir = out_path(`vault-cloud-test-${random_uuid()}`)
const issuer = dev_issuer()
const secret = 'vault-cloud-test-secret-at-least-thirty-two!'
const storage = store_of(disk(dir))
let server
let base
/** @type {string[]} */
const logged = []

before(async () => {
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    halo_pass_secret: secret,
    log: line => logged.push(line)
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const as = phone => ({ authorization: `Bearer ${issuer.token(phone)}` })
const call = (method, path, { headers = {}, body } = {}) =>
  fetch(`${base}/${path}`, { method, headers, body })

const plan = (phone, title) =>
  `---\nitemid: "/${phone}/projects/1"\n---\n\n# ${title}\n`

it('a person reads their own uploaded plans from storage', async () => {
  await storage.put(`people/${A}/vault/Projects/a.md`, plan(A, 'Mine'))
  await storage.put(`people/${B}/vault/Projects/b.md`, plan(B, 'Theirs'))
  const mine = await call('GET', 'v1/vault/projects', { headers: as(A) })
  assert.equal(mine.status, 200)
  assert.deepEqual(
    read_items(await mine.text(), 'plan').map(item => item.path),
    ['Projects/a.md']
  )
  const one = await call('GET', 'v1/vault/plan?path=Projects/a.md', {
    headers: as(A)
  })
  assert.deepEqual(
    read_items(await one.text(), 'plan').map(item => item.title),
    ['Mine']
  )
  const theirs = await call('GET', 'v1/vault/plan?path=Projects/b.md', {
    headers: as(A)
  })
  assert.equal(theirs.status, 404)
  const note = await call('GET', 'v1/vault/note?path=Projects/a.md', {
    headers: as(A)
  })
  assert.match(await note.text(), /Mine/)
})

it('a folder plan beside scout.html is listed as a scout', async () => {
  await storage.put(
    `people/${A}/vault/Projects/scout-plan/index.md`,
    plan(A, 'Scout plan').replace('/projects/1', '/projects/3')
  )
  await storage.put(
    `people/${A}/vault/Projects/scout-plan/scout.html`,
    '<article itemtype="/scout"></article>'
  )
  const listed = await call('GET', 'v1/vault/projects', { headers: as(A) })
  const item = read_items(await listed.text(), 'plan').find(
    plan => plan.path === 'Projects/scout-plan/index.md'
  )
  assert.equal(item?.scout, 'true')
})

it('the plan list says how long each step took', async () => {
  const listed = await call('GET', 'v1/vault/projects', { headers: as(A) })
  const steps = (listed.headers.get('server-timing') ?? '')
    .split(', ')
    .map(step => step.split(';')[0])
  assert.deepEqual(steps, ['rights', 'graph', 'total'])
})

it('v7: the access check decides a vault read; a pass for one folder reads no plans', async () => {
  const read = pass =>
    call('GET', 'v1/vault/projects', {
      headers: { authorization: `Bearer ${pass}` }
    })
  const whole = issue_harness_pass({ phone: A, id: 'a-000000000001' }, secret)
  assert.equal((await read(whole)).status, 200)
  const narrow = issue_harness_pass(
    { phone: A, id: 'a-000000000002', paths: ['work/site'] },
    secret
  )
  assert.equal((await read(narrow)).status, 404)
})

it('a signed-out reader opens no unshared plan, and another person opens nothing', async () => {
  const signed_out = await call('GET', 'v1/vault/projects')
  assert.equal(signed_out.status, 200)
  assert.deepEqual(read_items(await signed_out.text(), 'plan'), [])
  const theirs = await call('GET', 'v1/vault/note?path=Projects/b.md', {
    headers: as(A)
  })
  assert.equal(theirs.status, 404)
  const item = await call(
    'GET',
    `v1/vault/item?itemid=${encodeURIComponent(`/${B}/projects/1`)}`,
    {
      headers: as(A)
    }
  )
  assert.equal(item.status, 404)
})

it('a write through sync shows on the next read', async () => {
  assert.equal(
    (
      await call('PUT', `people/${A}/vault/Projects/c.md`, {
        headers: as(A),
        body: plan(A, 'Fresh').replace('projects/1', 'projects/2')
      })
    ).status,
    200
  )
  const listed = await call('GET', 'v1/vault/projects', { headers: as(A) })
  assert.deepEqual(
    read_items(await listed.text(), 'plan')
      .map(item => item.path)
      .sort(),
    ['Projects/a.md', 'Projects/c.md', 'Projects/scout-plan/index.md']
  )
})

it("a person hears their own vault changes, never another's", async () => {
  const heard = []
  const stream = request(
    `${base}/v1/vault/events`,
    { headers: as(B) },
    response => {
      response.setEncoding('utf8')
      response.on('data', chunk => {
        for (const line of chunk.split('\n'))
          if (line.startsWith('data: '))
            heard.push(read_item(line.slice('data: '.length), 'change')?.path)
      })
    }
  )
  stream.end()
  await new Promise(done => setTimeout(done, 50))
  await call('PUT', `people/${A}/vault/Projects/d.md`, {
    headers: as(A),
    body: 'theirs'
  })
  await call('PUT', `people/${B}/vault/Projects/e.md`, {
    headers: as(B),
    body: 'mine'
  })
  await new Promise(done => setTimeout(done, 100))
  stream.destroy()
  assert.deepEqual(heard, [`people/${B}/vault/Projects/e.md`])
})

it('x4: a member sees the plans of the orgs they are in, named by the org', async () => {
  const C = '+15555550102'
  await storage.put(
    'orgs/+team/members.html',
    members_html({
      name: '+team',
      short: 'Team',
      founder: { name: 'A', phone: A },
      members: [{ name: 'B', phone: B }]
    })
  )
  await storage.put(
    'orgs/+team/Projects/shared.md',
    plan(A, 'Shared').replace('projects/1', 'projects/9')
  )
  await storage.put(
    'orgs/+team/Projects/big/index.md',
    plan(A, 'Folder').replace('projects/1', 'projects/8')
  )
  await storage.put(
    'orgs/+team/Archive/Projects/old/index.md',
    plan(A, 'Old').replace('projects/1', 'projects/7')
  )
  const theirs = await call('GET', 'v1/vault/projects', { headers: as(B) })
  const plans = read_items(await theirs.text(), 'plan')
  const shared = plans.filter(item => item.area === 'Team')
  assert.deepEqual(shared.map(item => item.title).sort(), [
    'Folder',
    'Old',
    'Shared'
  ])
  assert.equal(shared.find(item => item.title === 'Old')?.archived, 'true')
  assert.ok(plans.some(item => item.path === 'Projects/b.md'))
  const dated = plans.map(item => item.updated)
  assert.ok(dated.every(Boolean))
  assert.deepEqual(dated, dated.toSorted().reverse())
  const outside = await call('GET', 'v1/vault/projects', { headers: as(C) })
  const seen =
    outside.status === 200 ? read_items(await outside.text(), 'plan') : []
  assert.ok(!seen.some(item => item.area === 'Team'))
  const id = encodeURIComponent(`/${A}/projects/9`)
  const opened = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(B)
  })
  assert.equal(opened.status, 200)
  assert.match(await opened.text(), /Shared/)
  const refused = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(C)
  })
  assert.equal(refused.status, 404)
})

it('a member reads one org plan by its path; others do not', async () => {
  const C = '+15555550102'
  const path = encodeURIComponent('orgs/+team/Projects/big/index.md')
  const one = await call('GET', `v1/vault/plan?path=${path}`, {
    headers: as(B)
  })
  assert.equal(one.status, 200)
  const [found] = read_items(await one.text(), 'plan')
  assert.equal(found.title, 'Folder')
  assert.equal(found.path, 'orgs/+team/Projects/big/index.md')
  const refused = await call('GET', `v1/vault/plan?path=${path}`, {
    headers: as(C)
  })
  assert.equal(refused.status, 404)
})

it('x5: a member opens an org dashboard by its itemid; others do not', async () => {
  await storage.put(
    'orgs/+team/Resources/dashboard.md',
    '---\nitemid: "/' +
      A +
      '/pages/7"\ntitle: Team dashboard\nlayout: app\n---\n\n# Team dashboard\n\n| Stories |\n| --- |\n| 12 |\n'
  )
  const id = encodeURIComponent(`/${A}/pages/7`)
  const opened = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(B)
  })
  assert.equal(opened.status, 200)
  const page = read_item(await opened.text(), 'note')
  assert.equal(page.title, 'Team dashboard')
  assert.match(page.text, /\| 12 \|/)
  const outside = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as('+15555550102')
  })
  assert.equal(outside.status, 404)
})

it('use case 7: an itemid under a phone opens a plan that moved to an org archive', async () => {
  await storage.put(
    'orgs/+team/Archive/Projects/moved/index.md',
    plan(A, 'Moved').replace('projects/1', 'projects/13')
  )
  const id = encodeURIComponent(`/${A}/projects/13`)
  const opened = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(B)
  })
  assert.equal(opened.status, 200)
  assert.match(await opened.text(), /Moved/)
  assert.match(opened.headers.get('server-timing') ?? '', /graph;dur=/)
  const outside = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as('+15555550102')
  })
  assert.equal(outside.status, 404)
})

it('r7: a second person shares a session, and another person finds it by a plan word', async () => {
  const D = '+15555550103'
  const E = '+15555550104'
  const session = (phone, stamp, body) =>
    storage.put(
      `people/${phone}/vault/Sessions/${stamp}.html`,
      `<h1>${body}</h1>`
    )
  await session(D, '2026-12-16T10-00-00-000Z_shared', 'Graph memory plan')
  await session(E, '2026-12-17T10-00-00-000Z_hidden', 'Graph memory plan')
  for (let i = 0; i < 12; i++)
    await session(
      B,
      `2026-12-01T10-00-${String(i).padStart(2, '0')}-000Z_own`,
      'Graph memory plan'
    )
  const find = () =>
    call('GET', 'v1/sessions?q=graph%20memory&limit=5', { headers: as(B) })
  assert.doesNotMatch(await (await find()).text(), /shared/)
  await storage.put(
    `people/${D}/rights.html`,
    `<ul><li itemscope itemtype="https://schema.org/DigitalDocumentPermission"><data itemprop="grantee" value="commons"></data><a itemprop="permissionType" href="https://schema.org/ReadPermission">read</a><a itemprop="about" href="/${D}/vault/Sessions/">sessions</a></li></ul>`
  )
  const found = await (await find()).text()
  assert.match(found, /shared/)
  assert.doesNotMatch(found, /hidden/)
})

it('an org note search lists only the note folders, never a data folder', async () => {
  await storage.put(
    'orgs/+team/data/stray.md',
    `---\nitemid: "/${A}/pages/6"\n---\n\n# Stray\n`
  )
  const id = encodeURIComponent(`/${A}/pages/6`)
  const opened = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(B)
  })
  assert.equal(opened.status, 404)
})

it('a vault request logs the time its index spent listing and reading', async () => {
  const C = '+15555550102'
  await storage.put(`people/${C}/vault/Notes/timed.md`, '# Timed\n')
  const found = await call('GET', 'v1/vault/search?q=timed', {
    headers: as(C)
  })
  assert.equal(found.status, 200)
  const line = logged.findLast(entry => entry.includes('/v1/vault/search'))
  assert.match(line ?? '', / list=\d+ms read\(1\)=\d+ms/)
})

it('m2: a member searches and reads org notes; a stranger sees none', async () => {
  const C = '+15555550102'
  await storage.put(
    'orgs/+team/Resources/linked.md',
    `---\nitemid: "/${A}/pages/41"\n---\n\n# Linked note\n\nbackpacks and tent poles\n`
  )
  for (let i = 0; i < 12; i++)
    await storage.put(
      `people/${B}/vault/Resources/tent-own-${i}.md`,
      `---\nitemid: "/${B}/pages/${100 + i}"\n---\n\n# Own tent ${i}\n\ntent notes\n`
    )
  const mine = await call('GET', 'v1/vault/search?q=tent', { headers: as(B) })
  assert.equal(mine.status, 200)
  const hits = read_items(await mine.text(), 'hit')
  assert.ok(hits.some(hit => hit.path === 'orgs/+team/Resources/linked.md'))
  const read = await call(
    'GET',
    `v1/vault/note?path=${encodeURIComponent('orgs/+team/Resources/linked.md')}`,
    { headers: as(B) }
  )
  assert.equal(read.status, 200)
  assert.match(await read.text(), /tent poles/)
  const stranger = await call('GET', 'v1/vault/search?q=tent', {
    headers: as(C)
  })
  const none = read_items(await stranger.text(), 'hit')
  assert.ok(!none.some(hit => hit.path.includes('+team')))
  const refused = await call(
    'GET',
    `v1/vault/note?path=${encodeURIComponent('orgs/+team/Resources/linked.md')}`,
    { headers: as(C) }
  )
  assert.equal(refused.status, 404)
  const wrote = await call('PUT', 'orgs/+team/Resources/fresh.md', {
    headers: as(A),
    body: `---\nitemid: "/${A}/pages/42"\n---\n\n# Fresh note\n\nfresh pineapples\n`
  })
  assert.equal(wrote.status, 200)
  const later = await call('GET', 'v1/vault/search?q=pineapples', {
    headers: as(B)
  })
  assert.ok(
    read_items(await later.text(), 'hit').some(
      hit => hit.path === 'orgs/+team/Resources/fresh.md'
    )
  )
})

it('n3: a poster opens by itemid for anyone only while a Thoughts grant shares it', async () => {
  const D = '+15555550103'
  const poster = `/${D}/posters/1798822800000`
  await storage.put(
    `people/${D}/vault/Thoughts/2027/01-01 Friday evening/2027-01-01 evening 180000.000.html`,
    `<svg itemid="${poster}" itemscope itemtype="https://schema.org/VisualArtwork"></svg>\n`
  )
  const id = encodeURIComponent(poster)
  const mine = await call('GET', `v1/vault/item?itemid=${id}`, {
    headers: as(D)
  })
  assert.equal(mine.status, 200)
  const file = read_item(await mine.text(), 'note')
  assert.equal(
    file.path,
    'Thoughts/2027/01-01 Friday evening/2027-01-01 evening 180000.000.html'
  )
  assert.match(file.text, /VisualArtwork/)
  const private_read = await call('GET', `v1/vault/item?itemid=${id}`)
  assert.equal(private_read.status, 404)
  await storage.put(
    `people/${D}/rights.html`,
    `<ul><li itemscope itemtype="https://schema.org/DigitalDocumentPermission"><data itemprop="grantee" value="commons"></data><a itemprop="permissionType" href="https://schema.org/ReadPermission">read</a><a itemprop="about" href="/${D}/vault/Thoughts/">thoughts</a></li></ul>`
  )
  const shared = await call('GET', `v1/vault/item?itemid=${id}`)
  assert.equal(shared.status, 200)
})
