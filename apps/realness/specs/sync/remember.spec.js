/** remember on the sync server: sessions, vault notes, and the plan graph. */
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

const A = '+15555550130'
const dir = out_path(`remember-test-${randomUUID()}`)
const issuer = dev_issuer()
const storage = store_of(disk(dir))
const graphs = vault_graph({ storage })
let server
let base

const PLAN = `---
description: Test plan.
itemid: "/+15555550130/projects/1"
---
# Test Plan

\`\`\`mermaid
flowchart LR
  a1["a1 fix gate"] --> G2{{"G2 Scott decides"}}
  G2 --> a2["a2 ship"]
  class G2 gate;
  class a1 done;
\`\`\`

## Nodes

| id | track | goal | effort | done when |
| --- | --- | --- | --- | --- |
| a1 | T | Fix gate | cheap | Done |
| G2 | T | Scott decides | gate | Scott tries it |
| a2 | T | Ship | cheap | Live |

### Decisions

- 2026-12-01: Keep the gate card simple.
`

const SESSION = `<!doctype html>
<article itemscope itemtype="/sessions/session" itemid="/+15555550130/sessions/s1"><span itemprop="timestamp">2026-12-21T10:00:00.000Z</span><span itemprop="cwd">/work/realness</span></article>
<article itemscope itemtype="/sessions/message" itemid="/+15555550130/sessions/s1/0"><span itemprop="timestamp">2026-12-21T10:00:01.000Z</span><div itemprop="message" itemscope><span itemprop="role">user</span><pre itemprop="content">Fix the dashboard gate in Projects/test-plan/index.md</pre></div></article>
<article itemscope itemtype="/sessions/message" itemid="/+15555550130/sessions/s1/1"><span itemprop="timestamp">2026-12-21T10:00:02.000Z</span><div itemprop="message" itemscope><span itemprop="role">assistant</span><ol itemprop="content"><li><pre itemprop="text">We decided to keep the gate card simple and moved dash3.</pre></li></ol></div></article>
<article itemscope itemtype="/sessions/message" itemid="/+15555550130/sessions/s1/2"><span itemprop="timestamp">2026-12-21T10:00:03.000Z</span><div itemprop="message" itemscope><span itemprop="role">user</span><pre itemprop="content">We decided to switch the dashboard to Projects/test-plan/index.md sync.</pre></div></article>
`

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put(`people/${A}/vault/Projects/test-plan/index.md`, PLAN)
  await storage.put(
    `people/${A}/vault/Resources/AI/Note.md`,
    '---\nitemid: "/+15555550130/notes/1"\n---\n# Dashboard gate note\n'
  )
  await storage.put(
    `people/${A}/vault/Sessions/today.html.gz`,
    gzipSync(SESSION)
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

const as = phone => ({ authorization: `Bearer ${issuer.token(phone)}` })
const post = async body => {
  const response = await fetch(`${base}/v1/remember`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  return response
}

it('m1: remembers sessions and vault notes from cloud vault, not a VM', async () => {
  assert.equal(
    (
      await fetch(`${base}/v1/remember`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      })
    ).status,
    401
  )
  const response = await post({ action: 'search', query: 'dashboard gate' })
  assert.equal(response.status, 200)
  const answer = await response.json()
  assert.match(answer.text, /2 matches for "dashboard gate"/)
  assert.match(answer.text, /vault\/Sessions\/today\.html\.gz/)
  assert.match(answer.text, /We decided to keep the gate card simple/)
  assert.match(answer.text, /Resources\/AI\/Note\.md/)
  assert.equal(answer.details.count, 2)
  assert.equal(answer.details.notes, 2)
})

it('m1: reads a vault note and answers a plan related query', async () => {
  const note = await post({
    action: 'note',
    path: 'Resources/AI/Note.md'
  })
  const note_answer = await note.json()
  assert.match(note_answer.text, /Dashboard gate note/)

  const related = await post({ action: 'related', path: 'test-plan' })
  assert.equal(related.status, 200)
  const answer = await related.json()
  assert.match(answer.text, /Test Plan \(plan\)/)
  assert.match(answer.text, /a1 fix gate \[a1\]/)
  assert.match(answer.text, /Keep the gate card simple/)
  assert.match(answer.text, /vault\/Sessions\/today\.html\.gz/)
})

it('m1: finds unwritten decision-like turns for a plan', async () => {
  const response = await post({ action: 'unwritten', path: 'test-plan' })
  const answer = await response.json()
  assert.match(answer.text, /Unwritten decisions for Test Plan/)
  assert.equal(answer.details.count, 1)
  assert.match(answer.text, /switch the dashboard/)
})

it('k4: where walks the graph to the last session and names the next step', async () => {
  const response = await post({ action: 'where', path: 'test-plan' })
  assert.equal(response.status, 200)
  const answer = await response.json()
  assert.match(answer.text, /Last session: vault\/Sessions\/today\.html\.gz/)
  assert.match(answer.text, /switch the dashboard/)
  assert.match(answer.text, /Next step: G2 - Scott decides/)
  assert.equal(answer.details.session, 'vault/Sessions/today.html.gz')
  assert.equal(answer.details.next, 'G2')
})
