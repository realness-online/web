/**
 * r11: a missing, corrupt, or crashing graph helper does not hang or crash
 * the sync server; the next request recovers.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync as exec_file_sync } from 'node:child_process'
import { existsSync as exists_sync } from 'node:fs'
import { chmod, mkdtemp, rm, writeFile as write_file } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { disk } from '#root/src/can/disk.js'
import { members_html } from '#root/src/can/members.js'
import { store_of } from '#root/src/can/store.js'
import {
  PLAN_GRAPH_KEY,
  plan_graph,
  read_revision
} from '#root/src/sync/plan-graph.js'
import { rights } from '#root/src/sync/rights.js'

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

const A = '+15555550100'
const plan = `---\nitemid: "/${A}/projects/1"\n---\n\n# A plan\n`

const fresh = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-graph-hardiness-'))
  return { dir, storage: store_of(disk(dir)) }
}

const fake_helper = async (dir, mode) => {
  const path = join(dir, `fake-helper-${mode}.mjs`)
  const body = `#!/usr/bin/env node
import { readFileSync as read_file_sync, writeFileSync as write_file_sync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'build') {
  read_file_sync(0)
  write_file_sync(args[1], 'x')
  process.exit(0)
}
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffer += chunk
  while (buffer.includes('\\n')) {
    const at = buffer.indexOf('\\n')
    buffer = buffer.slice(at + 1)
    ${mode === 'hang' ? '' : 'process.stdout.write(JSON.stringify({ columns: [], rows: [] }) + "\\n")'}
    ${mode === 'exit_after_one' ? 'process.exit(0)' : ''}
  }
})
setInterval(() => {}, 1000)
`
  await write_file(path, body)
  await chmod(path, 0o755)
  return path
}

it('r11: a missing helper returns an error quickly and does not loop', async () => {
  const { dir, storage } = await fresh()
  let logs = 0
  const graph = plan_graph({
    storage,
    rights: rights(storage),
    helper: '/nonexistent-graph-helper',
    log: () => {
      logs++
    }
  })
  try {
    const started = performance.now()
    await assert.rejects(graph.plans_for(A))
    assert.ok(performance.now() - started < 2000)
    assert.equal(logs, 0)
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r11: corrupt saved graph rebuilds and answers', async () => {
  const { dir, storage } = await fresh()
  await storage.put(`people/${A}/vault/Projects/a.md`, plan)
  await storage.put(PLAN_GRAPH_KEY, Buffer.from('not a relate file'), {
    meta: { revision: '' }
  })
  const graph = plan_graph({ storage, rights: rights(storage) })
  try {
    const list = await graph.plans_for(A)
    assert.deepEqual(
      list.map(item => item.path),
      [`people/${A}/vault/Projects/a.md`]
    )
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r11: a helper that exits after one answer restarts for the next query', async () => {
  const { dir, storage } = await fresh()
  const fake = await fake_helper(dir, 'exit_after_one')
  const graph = plan_graph({
    storage,
    rights: rights(storage),
    helper: fake
  })
  try {
    assert.deepEqual(await graph.plans_for(A), [])
    assert.deepEqual(await graph.plans_for(A), [])
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r11: a hung query times out and kills the helper', async () => {
  const { dir, storage } = await fresh()
  const fake = await fake_helper(dir, 'hang')
  const graph = plan_graph({ storage, rights: rights(storage), helper: fake })
  try {
    const started = performance.now()
    await assert.rejects(graph.plans_for(A), /timed out/)
    assert.ok(performance.now() - started < 2500)
    assert.ok(graph)
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r11: a saved graph with a missing helper returns an error, no crash', async () => {
  const { dir, storage } = await fresh()
  await storage.put(PLAN_GRAPH_KEY, Buffer.from('x'), {
    meta: { revision: '' }
  })
  const graph = plan_graph({
    storage,
    rights: rights(storage),
    helper: '/nonexistent-graph-helper'
  })
  try {
    await assert.rejects(graph.plans_for(A))
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r12: one unreadable plan page does not hide the other plans', async () => {
  const { dir, storage } = await fresh()
  const bad = `people/${A}/vault/Projects/bad.md`
  await storage.put(`people/${A}/vault/Projects/good.md`, plan)
  await storage.put(bad, plan)
  const original_get = storage.get.bind(storage)
  storage.get = async key => {
    if (key === bad) throw new Error('read failed')
    return original_get(key)
  }
  const logs = []
  const graph = plan_graph({
    storage,
    rights: rights(storage),
    log: line => logs.push(line)
  })
  try {
    const list = await graph.plans_for(A)
    assert.deepEqual(
      list.map(item => item.path),
      [`people/${A}/vault/Projects/good.md`]
    )
    assert.ok(logs.some(line => line.includes(`skip plan ${bad}`)))
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r12: a failed background rebuild retries once with backoff and recovers', async () => {
  const { dir, storage } = await fresh()
  await storage.put(`people/${A}/vault/Projects/a.md`, plan)
  const logs = []
  const graph = plan_graph({
    storage,
    rights: rights(storage),
    log: line => logs.push(line)
  })
  try {
    assert.equal((await graph.plans_for(A)).length, 1)
    const original_list = storage.list.bind(storage)
    let failed = false
    storage.list = async prefix => {
      if (!failed && prefix === 'people/') {
        failed = true
        throw new Error('list failed')
      }
      return original_list(prefix)
    }
    await storage.put(
      `people/${A}/vault/Projects/b.md`,
      plan.replace('/projects/1', '/projects/2')
    )
    await new Promise(done => setTimeout(done, 1300))
    const list = await graph.plans_for(A)
    assert.equal(list.length, 2)
    assert.equal(logs.filter(line => line.includes('list failed')).length, 1)
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r13: a rights change reaches a second server before its next list', async () => {
  const { dir, storage: first } = await fresh()
  const second = store_of(disk(dir))
  await first.put(
    'orgs/+realness/members.html',
    members_html({
      name: '+realness',
      short: 'Realness',
      founder: { name: 'A', phone: A },
      members: []
    })
  )
  const plan_path = `people/${A}/vault/Projects/a.md`
  await first.put(plan_path, plan)
  await first.put(
    `people/${A}/rights.html`,
    `<ul><li itemscope itemtype="https://schema.org/DigitalDocumentPermission">
<data itemprop="grantee" value="commons"></data>
<a itemprop="permissionType" href="https://schema.org/ReadPermission">read</a>
<a itemprop="about" href="/${A}/vault/Projects/a.md">plan</a>
</li></ul>`
  )
  const g1 = plan_graph({ storage: first, rights: rights(first) })
  const g2 = plan_graph({ storage: second, rights: rights(second) })
  try {
    assert.equal((await g1.commons_plans()).length, 1)
    assert.equal((await g2.commons_plans()).length, 1)
    await first.put(`people/${A}/rights.html`, '<ul></ul>')
    assert.deepEqual(await g2.commons_plans(), [])
  } finally {
    await g1.close()
    await g2.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('r14: a closed graph does not rebuild or bump on later writes', async () => {
  const { dir, storage } = await fresh()
  const graph = plan_graph({ storage, rights: rights(storage) })
  try {
    await graph.plans_for(A)
    await graph.close()
    await storage.put(
      `people/${A}/vault/Projects/late.md`,
      plan.replace('/projects/1', '/projects/9')
    )
    await new Promise(done => setTimeout(done, 200))
    assert.equal(await read_revision(storage), '')
    await assert.rejects(graph.plans_for(A), /graph closed/)
  } finally {
    await graph.close()
    await rm(dir, { recursive: true, force: true })
  }
})
