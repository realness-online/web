/** Every person's dashboard and gates, served from their cloud vault. */
import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { out_path } from '#root/lib/output.js'
import { dev_issuer } from '../../src/sync/dev-token.js'
import { rights } from '../../src/sync/rights.js'
import { sync_service } from '../../src/sync/server.js'
import { vault_graph } from '../../src/sync/vault-graph.js'
import { members_html } from '#root/src/can/members.js'

const A = '+15555550120'
const B = '+15555550121'
const dir = out_path(`dashboard-test-${randomUUID()}`)
const issuer = dev_issuer()
const storage = store_of(disk(dir))
let server
let graphs
let base

const PLAN = `---
description: Test plan.
itemid: "/+15555550120/projects/1"
related:
  - title: Keep
    href: ../../Resources/AI/Keep.md
---
# Test Plan

\`\`\`mermaid
flowchart LR
  a1["a1 done"] --> G2{{"G2 Scott decides"}}
  G2 --> a2["a2 next"]
  classDef gate fill:#7e531c;
  class G2 gate;
  class a1 done;
\`\`\`

## Nodes

| id | track | goal | effort | done when |
| --- | --- | --- | --- | --- |
| a1 | T | Done already | cheap | Done |
| G2 | T | Scott decides | gate | Scott tries the page |
| a2 | T | Next | cheap | Spec passes |

### Decisions

- 2026-12-01: A first decision.
`

const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)

const session = (stamps, text) =>
  `<!doctype html><article itemscope itemtype="/sessions/message" itemid="/x/1"><span itemprop="timestamp">${stamps}</span><div itemprop="message" itemscope><span itemprop="role">user</span><ol itemprop="content"><li><div itemscope><span itemprop="type">text</span><pre itemprop="text">${text}</pre></div></li></ol></div></article>`

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put(`people/${A}/vault/Projects/test-plan/index.md`, PLAN)
  await storage.put(
    `people/${A}/vault/Resources/AI/Keep.md`,
    '---\nitemid: "/+15555550120/notes/1"\nsource: "https://example.com/keep"\n---\n# Test Scott decides\n'
  )
  await storage.put(
    `people/${A}/vault/Archive/Projects/done-plan.md`,
    '---\nitemid: "/+15555550120/projects/2"\narchived: 2026-12-19\n---\n# Done Plan\n\n| id | goal | done when |\n| --- | --- | --- |\n| ~~a1~~ ✓ | Done | Done |\n'
  )
  await storage.put(
    `people/${A}/vault/Sessions/${YESTERDAY}T12-00-00Z_done.html`,
    gzipSync(session(`${YESTERDAY}T12:00:00.000Z`, 'Projects/done-plan.md'))
  )
  await storage.put(
    `people/${A}/vault/Sessions/${YESTERDAY}T10-00-00Z_abc.html`,
    gzipSync(
      session(
        `${YESTERDAY}T10:00:00.000Z`,
        'worked on Projects/test-plan/index.md'
      )
    )
  )
  for (const sub of ['a', 'b', 'c'])
    await storage.put(
      `people/${A}/vault/Projects/test-plan/${sub}/index.md`,
      PLAN.replace('# Test Plan', `# Sub ${sub}`).replace(
        'projects/1',
        `projects/sub-${sub}`
      )
    )
  await storage.put(
    `people/${A}/vault/Sessions/${YESTERDAY}T11-00-00Z_sub.html`,
    gzipSync(
      session(
        `${YESTERDAY}T11:00:00.000Z`,
        'Projects/test-plan/index.md test-plan/a/index.md test-plan/b/index.md test-plan/c/index.md Projects/other-plan/'
      )
    )
  )
  await storage.put(
    'orgs/+team/members.html',
    members_html({
      name: '+team',
      short: 'Team',
      founder: { name: 'A', phone: A },
      members: []
    })
  )
  await storage.put(
    'orgs/+team/Projects/shared/index.md',
    PLAN.replace('# Test Plan', '# Team Plan').replace(
      'projects/1',
      'projects/team'
    )
  )
  await storage.put(
    `people/${A}/vault/Sessions/${YESTERDAY}T13-00-00Z_team.html`,
    gzipSync(
      session(
        `${YESTERDAY}T13:00:00.000Z`,
        'worked on Projects/shared/index.md'
      )
    )
  )
  await storage.put(
    'orgs/+team/Projects/outer/inner/index.md',
    PLAN.replace('# Test Plan', '# Inner Plan').replace(
      'projects/1',
      'projects/inner'
    )
  )
  graphs = vault_graph({ storage, log: () => {} })
  server = sync_service({
    storage,
    graphs,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    origins: ['https://realness.example'],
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

const as = phone => ({ authorization: `Bearer ${issuer.token(phone)}` })

it('serves the signed-in person a dashboard built from their cloud vault', async () => {
  assert.equal((await fetch(`${base}/v1/dashboard`)).status, 401)
  const response = await fetch(`${base}/v1/dashboard`, { headers: as(A) })
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /<h2 itemprop="name">.*Test Plan/s)
  assert.match(html, /Scott decides/)
  assert.match(html, /data-heat="hot"/)
  assert.match(
    html,
    /Test Plan[\s\S]*?5 sessions in 14 days[\s\S]*?Inner plans[\s\S]*?Sub a/
  )
  assert.doesNotMatch(html, /Recent activity/)
  assert.doesNotMatch(html, /<h2 itemprop="name">.*Sub a/)
  assert.match(html, /<h2 itemprop="name">.*Team Plan/s)
  assert.match(html, /Team Plan[\s\S]*?1 session in 14 days/)
  assert.match(html, /<h2 itemprop="name">.*Inner Plan/s)
  assert.match(
    html,
    /Linked notes[\s\S]*?Test Scott decides[\s\S]*?example\.com/
  )
})

it('lists the person gates, approves one into their plan, and undoes it', async () => {
  assert.equal((await fetch(`${base}/v1/gates`)).status, 401)
  const list = await fetch(`${base}/v1/gates`, { headers: as(A) })
  assert.equal(list.status, 200)
  const html = await list.text()
  assert.match(html, /itemprop="alternateName">G2</)
  assert.match(html, /itemprop="file">Projects\/test-plan\/index.md</)

  const approved = await fetch(`${base}/v1/gates/answer`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({ file: 'Projects/test-plan/index.md', id: 'G2' })
  })
  assert.equal(approved.status, 204)
  const saved = await (
    await storage.get(`people/${A}/vault/Projects/test-plan/index.md`)
  ).body
  assert.match(String(saved), /\| ~~G2~~ ✓ \|/)
  assert.equal(
    (
      await (await fetch(`${base}/v1/gates`, { headers: as(A) })).text()
    ).includes('itemprop="file">Projects/test-plan/index.md<'),
    false
  )

  const undone = await fetch(`${base}/v1/gates/undo`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({ file: 'Projects/test-plan/index.md', id: 'G2' })
  })
  assert.equal(undone.status, 204)
  assert.match(
    await (await fetch(`${base}/v1/gates`, { headers: as(A) })).text(),
    /itemprop="file">Projects\/test-plan\/index.md</
  )
})

it('lists the gates in the orgs a person is in, and approves one there', async () => {
  const html = await (
    await fetch(`${base}/v1/gates`, { headers: as(A) })
  ).text()
  assert.match(
    html,
    /itemprop="file">orgs\/\+team\/Projects\/shared\/index.md</
  )
  assert.match(html, /itemprop="name">Team Plan</)
  assert.match(html, /itemprop="name">Inner Plan</)

  const outsider = await fetch(`${base}/v1/gates/answer`, {
    method: 'POST',
    headers: { ...as(B), 'content-type': 'application/json' },
    body: JSON.stringify({
      file: 'orgs/+team/Projects/shared/index.md',
      id: 'G2'
    })
  })
  assert.equal(outsider.status, 404)

  const approved = await fetch(`${base}/v1/gates/answer`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({
      file: 'orgs/+team/Projects/shared/index.md',
      id: 'G2'
    })
  })
  assert.equal(approved.status, 204)
  const saved = await (
    await storage.get('orgs/+team/Projects/shared/index.md')
  ).body
  assert.match(String(saved), /\| ~~G2~~ ✓ \|/)
  assert.match(String(saved), /G2: Gate approved on the dashboard/)
})
