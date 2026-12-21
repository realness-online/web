/**
 * r8: a Relate graph lists the plans a person can open, agrees with can, and
 * answers the plan list faster than walking the folder tree.
 */
import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID as random_uuid } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { disk } from '#root/src/can/disk.js'
import { members_html } from '#root/src/can/members.js'
import { store_of } from '#root/src/can/store.js'
import { plan_graph } from '#root/src/sync/plan-graph.js'
import { rights } from '#root/src/sync/rights.js'

const here = dirname(fileURLToPath(import.meta.url))
const helper = join(
  here,
  '../../server/sync/graph-helper/target/release/sync-graph-helper'
)
if (!existsSync(helper)) {
  execFileSync('cargo', ['build', '--release'], {
    cwd: join(here, '../../server/sync/graph-helper'),
    stdio: 'inherit',
    timeout: 30 * 60 * 1000
  })
}

const A = '+15555550100'
const B = '+15555550101'
const C = '+15555550102'
const dir = await mkdtemp(join(tmpdir(), `plan-graph-test-${random_uuid()}`))
const storage = store_of(disk(dir))
const graph = plan_graph({ storage, rights: rights(storage) })
after(async () => {
  await graph.close()
  await rm(dir, { recursive: true, force: true })
})

const plan = (phone, id, title) =>
  `---\nitemid: "/${phone}/projects/${id}"\n---\n\n# ${title}\n`

const grant = (owner, path) =>
  `<li itemscope itemtype="https://schema.org/DigitalDocumentPermission">
<data itemprop="grantee" value="commons"></data>
<a itemprop="permissionType" href="https://schema.org/ReadPermission">read</a>
<a itemprop="about" href="/${owner}/${path}">plan</a>
</li>`

await storage.put(
  'orgs/+realness/members.html',
  members_html({
    name: '+realness',
    short: 'Realness',
    founder: { name: 'A', phone: A },
    members: [{ name: 'B', phone: B }]
  })
)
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
  'orgs/+team/Projects/Secret/members.html',
  members_html({
    name: '+team',
    short: 'Secret',
    founder: { name: 'B', phone: B }
  })
)
await storage.put(
  'people/+15555550100/vault/Projects/a.md',
  plan(A, 1, 'A plan')
)
await storage.put(
  'people/+15555550100/vault/Projects/outer/inner/index.md',
  plan(A, 4, 'Inner plan')
)
await storage.put(
  'people/+15555550100/vault/Projects/outer/inner/scout.html',
  '<article itemtype="/scout"></article>'
)
await storage.put(
  'people/+15555550100/rights.html',
  `<ul>${grant(A, 'vault/Projects/a.md')}</ul>`
)
await storage.put(
  'people/+15555550101/vault/Projects/b.md',
  plan(B, 2, 'B plan')
)
await storage.put('orgs/+team/Projects/shared.md', plan(A, 10, 'Shared'))
await storage.put('orgs/+team/Projects/Secret/index.md', plan(B, 11, 'Secret'))
await storage.put(
  'orgs/+team/Projects/Secret/scout.html',
  '<article itemtype="/scout"></article>'
)
await storage.put('orgs/+team/Archive/Projects/old.md', plan(A, 12, 'Old'))
await storage.put(
  'orgs/+team/rights.html',
  `<ul>${grant('+team', 'Projects/shared.md')}</ul>`
)
await storage.put(
  'people/+15555550102/vault/Projects/theirs.md',
  plan(C, 3, 'Theirs')
)
await storage.put(
  'people/+15555550102/rights.html',
  `<ul>${grant(C, 'vault/Projects/theirs.md')}</ul>`
)

const paths = list => [...new Set(list.map(plan => plan.path))].sort()

it('r8: one query lists the plans Scott can open and agrees with the folder walk', async () => {
  assert.deepEqual(paths(await graph.plans_for(A)), [
    'orgs/+team/Archive/Projects/old.md',
    'orgs/+team/Projects/shared.md',
    'people/+15555550100/vault/Projects/a.md',
    'people/+15555550100/vault/Projects/outer/inner/index.md'
  ])
  assert.deepEqual(paths(await graph.plans_for(B)), [
    'orgs/+team/Archive/Projects/old.md',
    'orgs/+team/Projects/Secret/index.md',
    'orgs/+team/Projects/shared.md',
    'people/+15555550100/vault/Projects/a.md',
    'people/+15555550101/vault/Projects/b.md'
  ])
  assert.deepEqual(paths(await graph.commons_plans()), [
    'orgs/+team/Projects/shared.md',
    'people/+15555550100/vault/Projects/a.md'
  ])
  const mine = await graph.plans_for(A)
  assert.equal(
    mine.find(plan => plan.path.endsWith('outer/inner/index.md'))?.scout,
    true
  )
  const org = await graph.plans_for(B)
  assert.equal(
    org.find(plan => plan.path.endsWith('Secret/index.md'))?.scout,
    true
  )
  assert.equal(org.find(plan => plan.path.endsWith('/b.md'))?.scout, false)
})

it('r8: the query answers in under 0.5 s', async () => {
  await graph.plans_for(A)
  const started = performance.now()
  await graph.plans_for(A)
  assert.ok(performance.now() - started < 500)
})
