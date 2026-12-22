/**
 * k3: two sync copies over one store see the same per-vault graph after a
 * page write. Each copy applies the shared change log without a full rebuild.
 */
import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync as exec_file_sync } from 'node:child_process'
import { existsSync as exists_sync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { vault_graph } from '#root/src/sync/vault-graph.js'

const here = dirname(file_url_to_path(import.meta.url))
const helper = join(
  here,
  '../../server/sync/graph-helper/target/release/sync-graph-helper'
)
if (!exists_sync(helper)) {
  exec_file_sync('cargo', ['build', '--release'], {
    cwd: join(here, '../../server/sync/graph-helper'),
    stdio: 'inherit',
    timeout: 30 * 60 * 1000
  })
}

const A = '+15555550140'
const B = '+15555550141'
const dir = await mkdtemp(join(tmpdir(), 'vault-graph-test-'))
const first = store_of(disk(dir))
const second = store_of(disk(dir))
const g1 = vault_graph({ storage: first })
const g2 = vault_graph({ storage: second })

after(async () => {
  await g1.close()
  await g2.close()
  await rm(dir, { recursive: true, force: true })
})

const plan = (phone, id, title) =>
  `---\nitemid: "/${phone}/projects/${id}"\n---\n# ${title}\n\n\`\`\`mermaid\nflowchart LR\n  a["a first"] --> b["b next"]\n\`\`\`\n`

const rows = async (graph, owner, cypher) =>
  (await graph.query(owner, cypher)).rows

const session = (itemid, ts, text) =>
  `<article itemscope itemtype="/sessions/session" itemid="${itemid}"><span itemprop="timestamp">${ts}</span></article><article itemscope itemtype="/sessions/message"><span itemprop="timestamp">${ts}</span><div itemprop="message"><span itemprop="role">user</span><pre itemprop="text">${text}</pre></div></article>`

it('two sync copies see the same plan and note graph after a write', async () => {
  const owner = `people/${A}`
  assert.deepEqual(
    await rows(g1, owner, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    []
  )
  assert.deepEqual(
    await rows(g2, owner, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    []
  )

  await first.put(`people/${A}/vault/Projects/a.md`, plan(A, 1, 'A Plan'))
  const expectedPlan = [[`/${A}/projects/1`]]
  assert.deepEqual(
    await rows(g1, owner, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    expectedPlan
  )
  assert.deepEqual(
    await rows(g2, owner, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    expectedPlan
  )
  const steps = await rows(
    g2,
    owner,
    'MATCH (p:N {kind: "plan"})-[:CONTAINS]->(n:N) RETURN n.label'
  )
  assert.deepEqual(steps, [['a first'], ['b next']])

  await second.put(
    `people/${A}/vault/Resources/Design/Cool.md`,
    '---\nitemid: "/+15555550140/sources/9"\nsource: "https://example.com/cool"\ntags:\n  - "clippings"\n---\n# Cool Thing\n'
  )
  const linked = await rows(
    g1,
    owner,
    'MATCH (n:N)-[:SOURCED]->(s:N) RETURN n.id, s.id'
  )
  assert.deepEqual(linked, [
    ['/+15555550140/sources/9', 'https://example.com/cool']
  ])
})

it('vault graphs stay separate per owner and include orgs', async () => {
  await first.put(
    `orgs/+team/Projects/shared.md`,
    plan('+team', 2, 'Team Plan')
  )
  assert.deepEqual(
    await rows(g2, 'orgs/+team', 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    [['/+team/projects/2']]
  )
  assert.deepEqual(
    await rows(g2, `people/${B}`, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    []
  )
  assert.deepEqual(
    await rows(g2, `people/${A}`, 'MATCH (n:N {kind: "plan"}) RETURN n.id'),
    [[`/${A}/projects/1`]]
  )
})
it('links related notes and touched plans from session pages', async () => {
  const owner = `people/${A}`
  await first.put(
    `people/${A}/vault/Resources/Design/Cool2.md`,
    '---\nitemid: "/+15555550140/sources/10"\ntags:\n  - "clippings"\n---\n# Cool Two\n'
  )
  await first.put(
    `people/${A}/vault/Projects/linked.md`,
    `---\nitemid: "/${A}/projects/3"\nrelated:\n  - title: Cool Two\n    href: ../Resources/Design/Cool2.md\n---\n# Linked Plan\n\n`
  )
  await first.put(
    `people/${A}/vault/Sessions/s-one.html`,
    session(
      `/${A}/sessions/s-one`,
      '2026-12-20T10:00:00.000Z',
      'worked on Projects/linked.md'
    )
  )
  assert.deepEqual(
    await rows(
      g1,
      owner,
      'MATCH (p:N {kind: "plan"})-[:RELATED]->(n:N) RETURN p.id, n.id'
    ),
    [[`/${A}/projects/3`, '/+15555550140/sources/10']]
  )
  assert.deepEqual(
    await rows(
      g1,
      owner,
      'MATCH (s:N {kind: "session"})-[:TOUCHED]->(p:N {kind: "plan"}) RETURN s.id, s.ts, p.id'
    ),
    [[`/${A}/sessions/s-one`, '2026-12-20T10:00:00.000Z', `/${A}/projects/3`]]
  )
})
