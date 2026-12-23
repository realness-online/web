/** k7: suggested links between plans, served and saved by sync. */
import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { out_path } from '#root/lib/output.js'
import { read_items } from '#root/lib/items.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { vault_graph } from '#root/src/sync/vault-graph.js'
import { add_related } from '#root/src/sync/plan-suggest.js'

const A = '+15555550150'
const dir = out_path(`plan-suggest-test-${randomUUID()}`)
const issuer = dev_issuer()
const storage = store_of(disk(dir))
const graphs = vault_graph({ storage })
let server
let base

const plan = (n, title) =>
  `---\nitemid: "/${A}/projects/${n}"\n---\n# ${title}\n\nWork.\n`

const session = (id, paths) => `<!doctype html>
<article itemscope itemtype="/sessions/session" itemid="/${A}/sessions/${id}"><span itemprop="timestamp">2026-12-21T10:00:00.000Z</span><span itemprop="cwd">/work/realness</span></article>
<article itemscope itemtype="/sessions/message" itemid="/${A}/sessions/${id}/0"><span itemprop="timestamp">2026-12-21T10:00:01.000Z</span><div itemprop="message" itemscope><span itemprop="role">user</span><pre itemprop="content">Edit ${paths.join(' and ')}</pre></div></article>
`

const vault = path => `people/${A}/vault/${path}`
const as = { authorization: `Bearer ${issuer.token(A)}` }
const suggestions = async () => {
  const response = await fetch(`${base}/v1/vault/suggestions`, { headers: as })
  assert.equal(response.status, 200)
  return read_items(await response.text(), 'suggestion')
}
const post = (verb, body) =>
  fetch(`${base}/v1/vault/suggestions/${verb}`, {
    method: 'POST',
    headers: { ...as, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put(vault('Projects/alpha.md'), plan(1, 'Alpha'))
  await storage.put(vault('Projects/beta.md'), plan(2, 'Beta'))
  await storage.put(vault('Projects/gamma.md'), plan(3, 'Gamma'))
  await storage.put(
    vault('Sessions/s1.html.gz'),
    gzipSync(session('s1', ['Projects/alpha.md', 'Projects/beta.md']))
  )
  await storage.put(
    vault('Sessions/s2.html.gz'),
    gzipSync(
      session('s2', [
        'Projects/alpha.md',
        'Projects/beta.md',
        'Projects/gamma.md'
      ])
    )
  )
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    origins: ['https://realness.example'],
    graphs,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  server.close()
  await graphs.close()
  await rm(dir, { recursive: true, force: true })
})

it('k7: suggests plans worked on together, strongest first', async () => {
  const unsigned = await fetch(`${base}/v1/vault/suggestions`)
  assert.equal(unsigned.status, 401)
  const found = await suggestions()
  assert.deepEqual(found[0], {
    a: `/${A}/projects/1`,
    b: `/${A}/projects/2`,
    a_title: 'Alpha',
    b_title: 'Beta',
    sessions: '2',
    notes: ''
  })
  assert.equal(found.length, 3)
})

it('k7: Link writes related to both plans, and the pair is no longer suggested', async () => {
  const a = `/${A}/projects/1`
  const b = `/${A}/projects/2`
  assert.equal((await post('link', { a, b })).status, 204)
  const alpha = (await storage.get(vault('Projects/alpha.md'))).body.toString()
  const beta = (await storage.get(vault('Projects/beta.md'))).body.toString()
  assert.match(
    alpha,
    /related:\n {2}- title: "Beta"\n {4}href: \/\+15555550150\/projects\/2\n/
  )
  assert.match(
    beta,
    /related:\n {2}- title: "Alpha"\n {4}href: \/\+15555550150\/projects\/1\n/
  )
  const left = await suggestions()
  assert.equal(
    left.some(pair => pair.a === a && pair.b === b),
    false
  )
})

it('k7: Skip is remembered in the vault, and the pair is no longer suggested', async () => {
  const a = `/${A}/projects/1`
  const b = `/${A}/projects/3`
  assert.equal((await post('skip', { a: b, b: a })).status, 204)
  const page = (
    await storage.get(vault('Projects/suggested-links.html'))
  ).body.toString()
  assert.match(page, new RegExp(`itemid="/\\${A}/suggested-links"`))
  assert.equal(read_items(page, 'skipped').length, 1)
  const left = await suggestions()
  assert.deepEqual(
    left.map(pair => [pair.a_title, pair.b_title]),
    [['Beta', 'Gamma']]
  )
})

it('k7: Link refuses a plan that is not the person’s', async () => {
  const response = await post('link', {
    a: `/${A}/projects/1`,
    b: '/+19999999999/projects/1'
  })
  assert.equal(response.status, 404)
})

it('k7: add_related keeps other frontmatter and adds no duplicate', () => {
  const link = { title: 'Beta', href: '/+1/projects/2' }
  const once = add_related(
    '---\nitemid: "/+1/projects/1"\nrelated:\n  - title: Web\n    href: https://x.y\n---\n# A\n',
    link
  )
  assert.equal(
    once,
    '---\nitemid: "/+1/projects/1"\nrelated:\n  - title: Web\n    href: https://x.y\n  - title: "Beta"\n    href: /+1/projects/2\n---\n# A\n'
  )
  assert.equal(add_related(once, link), once)
  assert.equal(
    add_related('# A\n', link),
    '---\nrelated:\n  - title: "Beta"\n    href: /+1/projects/2\n---\n# A\n'
  )
})
