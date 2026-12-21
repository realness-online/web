/**
 * Graph Memory test
 *
 * Run: node --test .pi/extensions/memory/graph.test.js
 *
 * The graph is an index over pages, so the tests build a small vault and a
 * small turn table, then prove the links: a plan to its nodes and gates, a
 * plan to the plan it names, and a session to the plan its turns touched.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  build_graph,
  dag,
  decisions,
  find_node,
  front_matter,
  neighbours,
  touch_patterns,
  unwritten_decisions
} from './graph.js'
import { openIndex, related } from './index-db.js'

const PLAN = '---\nitemid: "/+1/projects/1"\nrelated:\n  - title: Other\n    href: other.md\n---\n# A Plan\n'

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'graph-memory-'))
  mkdirSync(join(root, 'vault/Projects/folder'), { recursive: true })
  mkdirSync(join(root, 'orgs'))
  writeFileSync(
    join(root, 'vault/Projects/a-plan.md'),
    `${PLAN}\n\`\`\`mermaid\nflowchart TD\n  a1["a1 start"] --> G{{"G gate"}}\n\`\`\`\n`
  )
  writeFileSync(join(root, 'vault/Projects/other.md'), '---\nitemid: "/+1/projects/2"\n---\n# Other\n')
  writeFileSync(join(root, 'vault/Projects/folder/index.md'), '---\nitemid: "/+1/projects/3"\n---\n# Folder Plan\n')
  return root
}

test('a mermaid DAG yields nodes, gates, and chained edges', () => {
  const { nodes, edges } = dag('```mermaid\nflowchart TD\n  a["a first"] --> G{{"G gate"}} --> b["b last"]\n```')
  assert.deepEqual(
    nodes.map(n => [n.id, n.kind]),
    [
      ['a', 'node'],
      ['G', 'gate'],
      ['b', 'node']
    ]
  )
  assert.deepEqual(edges, [
    { from: 'a', to: 'G' },
    { from: 'G', to: 'b' }
  ])
})

test('frontmatter gives the itemid and the related links', () => {
  assert.deepEqual(front_matter(PLAN), { itemid: '/+1/projects/1', related: [{ title: 'Other', href: 'other.md' }] })
})

test('a file plan matches by name and a folder plan by folder', () => {
  assert.deepEqual(touch_patterns('vault/Projects/a-plan.md'), ['%a-plan.md%'])
  assert.deepEqual(touch_patterns('vault/Projects/folder/index.md'), ['%folder/index.md%', '%Projects/folder/%'])
})

test('the graph links a plan to its nodes, the plan it names, and the sessions that touched it', () => {
  const root = fixture()
  const path = join(root, 'memory.db')
  const db = openIndex(path)
  db.prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)').run(
    't1',
    's1',
    'one.jsonl',
    'realness',
    '2026-12-01',
    'edit vault/Projects/a-plan.md'
  )
  db.prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)').run(
    't2',
    's2',
    'two.jsonl',
    'realness',
    '2026-12-02',
    'nothing here'
  )
  build_graph(db, root)
  const one_hop = neighbours(db, '/+1/projects/1')
  assert.deepEqual(
    one_hop
      .filter(n => n.kind === 'node' || n.kind === 'gate')
      .map(n => n.label)
      .sort(),
    ['G gate', 'a1 start']
  )
  assert.ok(one_hop.some(n => n.rel === 'related' && n.id === '/+1/projects/2'))
  assert.deepEqual(
    one_hop.filter(n => n.kind === 'session').map(n => n.label),
    ['one.jsonl']
  )
  assert.equal(find_node(db, 'a-plan')[0]?.id, '/+1/projects/1')
  db.close()
  const found = related('a-plan', { path, root })
  assert.equal(found.node.label, 'A Plan')
  assert.equal(found.sessions.length, 1)
  rmSync(root, { recursive: true, force: true })
})

test('a clipping links to its source, and its type is in the graph', () => {
  const root = fixture()
  mkdirSync(join(root, 'vault/Resources/AI'), { recursive: true })
  writeFileSync(
    join(root, 'vault/Resources/AI/cool.md'),
    '---\nitemid: "/+1/sources/1"\nsource: "https://example.com/cool"\ntags:\n  - "clippings"\n---\n# Cool Thing\n'
  )
  writeFileSync(
    join(root, 'vault/Resources/AI/star.md'),
    '---\nitemid: "/+1/sources/2"\ngithub: "owner/repo"\n---\n# Star Repo\n'
  )
  const db = openIndex(join(root, 'memory.db'))
  build_graph(db, root)
  const clip = neighbours(db, '/+1/sources/1')
  assert.deepEqual(
    clip.map(n => [n.kind, n.id, n.rel]),
    [['source', 'https://example.com/cool', 'sourced']]
  )
  assert.equal(db.prepare("SELECT kind FROM graph_node WHERE id = '/+1/sources/1'").get().kind, 'clipping')
  assert.equal(db.prepare("SELECT kind FROM graph_node WHERE id = '/+1/sources/2'").get().kind, 'note')
  const star = neighbours(db, '/+1/sources/2')
  assert.ok(star.some(n => n.rel === 'sourced' && n.id === 'https://github.com/owner/repo'))
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a clipping moved to Areas keeps its itemid and graph links', () => {
  const root = fixture()
  mkdirSync(join(root, 'vault/Clippings'), { recursive: true })
  mkdirSync(join(root, 'vault/Areas/Writing'), { recursive: true })
  const source = join(root, 'vault/Clippings/Cool.md')
  writeFileSync(
    source,
    '---\nitemid: "/+1/sources/9"\nsource: "https://example.com/cool"\ntags:\n  - "clippings"\n---\n# Cool Thing\n'
  )
  const db = openIndex(join(root, 'memory.db'))
  build_graph(db, root)
  assert.deepEqual(
    neighbours(db, '/+1/sources/9').map(n => [n.kind, n.id, n.rel]),
    [['source', 'https://example.com/cool', 'sourced']]
  )
  renameSync(source, join(root, 'vault/Areas/Writing/Cool.md'))
  build_graph(db, root)
  assert.deepEqual(
    neighbours(db, '/+1/sources/9').map(n => [n.kind, n.id, n.rel]),
    [['source', 'https://example.com/cool', 'sourced']]
  )
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a session link uses the itemid of its session page', () => {
  const root = fixture()
  mkdirSync(join(root, 'vault/Sessions'), { recursive: true })
  const page = join(root, 'vault/Sessions/s1.html')
  writeFileSync(
    page,
    '<article itemscope itemtype="/sessions/session" itemid="/+1/sessions/s1"><span itemprop="timestamp">2026-12-02T10:00:00.000Z</span></article>'
  )
  const db = openIndex(join(root, 'memory.db'))
  db.prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)').run(
    't1',
    's1',
    page,
    'realness',
    '2026-12-02',
    'edit vault/Projects/a-plan.md'
  )
  build_graph(db, root)
  assert.deepEqual(
    neighbours(db, '/+1/projects/1')
      .filter(n => n.kind === 'session')
      .map(n => n.id),
    ['/+1/sessions/s1']
  )
  assert.equal(db.prepare("SELECT count(*) AS n FROM graph_node WHERE id = 'session:s1'").get().n, 0)
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a folder plan is found by its folder name', () => {
  const root = fixture()
  const path = join(root, 'memory.db')
  const db = openIndex(path)
  build_graph(db, root)
  assert.equal(find_node(db, 'folder')[0]?.id, '/+1/projects/3')
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a decision is each bullet under Decisions, wrapped lines joined', () => {
  const text = '### Decisions\n\n- First one\n  continues here.\n- Second.\n\n### Notes\n\n- Not a decision.\n'
  assert.deepEqual(decisions(text), ['First one continues here.', 'Second.'])
})

test('a plan links each decision it records', () => {
  const root = fixture()
  writeFileSync(
    join(root, 'vault/Projects/decided.md'),
    '---\nitemid: "/+1/projects/4"\n---\n# Decided\n\n### Decisions\n\n- Keep the link table.\n'
  )
  const db = openIndex(join(root, 'memory.db'))
  build_graph(db, root)
  const linked = neighbours(db, '/+1/projects/4')
  assert.deepEqual(
    linked.filter(n => n.kind === 'decision').map(n => [n.label, n.rel]),
    [['Keep the link table.', 'decides']]
  )
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('an unwritten decision is a decision-like turn the plan records no line for', () => {
  const root = fixture()
  writeFileSync(
    join(root, 'vault/Projects/decided.md'),
    '---\nitemid: "/+1/projects/5"\n---\n# Decided\n\n### Decisions\n\n- Keep the link table for good.\n'
  )
  const db = openIndex(join(root, 'memory.db'))
  const add = db.prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)')
  add.run(
    't1',
    's1',
    'one.jsonl',
    'realness',
    '2026-12-01',
    'keep the link table for good\nedit vault/Projects/decided.md'
  )
  add.run(
    't2',
    's2',
    'two.jsonl',
    'realness',
    '2026-12-02',
    "we'll drop the cache tomorrow\nedit vault/Projects/decided.md"
  )
  build_graph(db, root)
  const found = unwritten_decisions(db, '/+1/projects/5')
  assert.deepEqual(
    found.map(c => c.text),
    ["we'll drop the cache tomorrow"],
    'the recorded decision is left out'
  )
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a related link written as a vault address points at that plan', () => {
  const root = fixture()
  writeFileSync(
    join(root, 'vault/Projects/linker.md'),
    '---\nitemid: "/+1/projects/7"\nrelated:\n  - title: Other\n    href: /vault#/+1/projects/8\n---\n# Linker\n'
  )
  const db = openIndex(join(root, 'memory.db'))
  build_graph(db, root)
  const link = db.prepare("SELECT to_id FROM graph_link WHERE from_id = '/+1/projects/7' AND kind = 'related'").get()
  assert.equal(link?.to_id, '/+1/projects/8')
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a session that touched two plans links to both, once each', () => {
  const root = fixture()
  const db = openIndex(join(root, 'memory.db'))
  const add = (id, text) =>
    db.prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)').run(id, 's1', 's1.jsonl', 'realness', '2026-12-02', text)
  add('t1', 'edit vault/Projects/a-plan.md')
  add('t2', 'edit vault/Projects/other.md')
  build_graph(db, root)
  build_graph(db, root)
  const touched = db.prepare(
    "SELECT to_id FROM graph_link WHERE kind = 'touched' AND from_id = 'session:s1' ORDER BY to_id"
  )
  assert.deepEqual(
    touched.all().map(r => r.to_id),
    ['/+1/projects/1', '/+1/projects/2']
  )
  db.close()
  rmSync(root, { recursive: true, force: true })
})

test('a later build links only the turns that landed since the last one', () => {
  const root = fixture()
  const path = join(root, 'memory.db')
  const db = openIndex(path)
  const add = (id, session, text) =>
    db
      .prepare('INSERT INTO turn VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, session, `${session}.jsonl`, 'realness', '2026-12-02', text)
  add('t1', 's1', 'edit vault/Projects/a-plan.md')
  const first = build_graph(db, root)
  const newest = db.prepare('SELECT coalesce(max(rowid), 0) AS n FROM turn').get().n
  add('t2', 's2', 'edit vault/Projects/a-plan.md')
  build_graph(db, root, { after_rowid: newest })
  const touched = db.prepare("SELECT from_id, count(*) AS n FROM graph_link WHERE kind = 'touched' GROUP BY from_id")
  assert.deepEqual(
    touched.all().map(r => [r.from_id, r.n]),
    [
      ['session:s1', 1],
      ['session:s2', 1]
    ]
  )
  assert.equal(first.nodes, 5)
  assert.deepEqual(
    neighbours(db, '/+1/projects/1')
      .filter(n => n.kind === 'session')
      .map(n => n.label)
      .sort(),
    ['s1.jsonl', 's2.jsonl']
  )
  db.close()
  rmSync(root, { recursive: true, force: true })
})
