import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  finished,
  matches,
  plan_activity,
  render_dashboard,
  sparkline,
  waiting_clippings,
  weights
} from '../../src/dashboard/build.js'

const note = (title, terms, extra = {}) => ({
  title,
  itemid: '',
  source: '',
  terms: new Set(terms),
  ...extra
})

test('a plan shows the kept notes that share its rare words', () => {
  const notes = [
    note('Hugo', ['blog', 'static', 'site'], {
      itemid: '/+1/sources/1',
      source: 'https://github.com/gohugoio/hugo'
    }),
    note('Fonts', ['site']),
    note('Cats', ['cats'])
  ]
  const plan = {
    title: 'Blog',
    goal: 'A static blog site',
    next: { id: 'b2', goal: 'Publish' }
  }
  const hits = matches(plan, notes, weights(notes), { min_score: 1 })
  assert.deepEqual(
    hits.map(hit => hit.note.title),
    ['Hugo']
  )
  assert.deepEqual(hits[0].shared.sort(), ['blog', 'site', 'static'])

  const html = render_dashboard(
    [
      {
        ...plan,
        itemid: '/+1/projects/1',
        changed: '2026-12-16T10:00:00Z',
        nodes: { total: 4, open: 3 },
        reading: hits,
        worked: {
          sessions: 3,
          week: 1,
          last: '2026-12-16T10:00:00Z',
          days: [0, 0, 1, 2],
          together: [
            {
              title: 'Hugo theme',
              file: 'vault/Projects/theme.md',
              itemid: '/+1/projects/2',
              shared: 2
            }
          ]
        }
      }
    ],
    '2026-12-16T12:00:00Z'
  )
  assert.match(
    html,
    /itemtype="https:\/\/schema.org\/Plan" itemid="\/\+1\/projects\/1"/
  )
  assert.match(html, /data-heat="hot"/)
  assert.match(
    html,
    /<ol aria-label="1 of 4 steps done"><li data-done=""><\/li><li data-next="" title="b2"><\/li><li><\/li><li><\/li><\/ol>/
  )
  assert.match(html, />today<\/time>/)
  assert.match(html, /aria-label="3 sessions in 4 days"/)
  assert.match(html, /<small>1 of 4 steps done<\/small>/)
  assert.match(html, /<small>3 sessions in 4 days<\/small>/)
  assert.match(html, /<strong>Next<\/strong> Publish/)
  assert.equal(html.match(/data-action="discuss"/g).length, 1)
  assert.equal(html.match(/data-action="recall"/g).length, 1)
  assert.match(html, /href="\/vault\/\+1\/sources\/1" itemprop="name">Hugo/)
  assert.match(
    html,
    /itemprop="isBasedOn" href="https:\/\/github.com\/gohugoio\/hugo">github.com<\/a>/
  )
  assert.match(html, /<h3>Your notes on this<\/h3>/)
  assert.match(html, /<h3>Worked on together<\/h3>/)
  assert.match(
    html,
    /<a href="\/vault\/\+1\/projects\/2" itemprop="isRelatedTo">Hugo theme<\/a> <small>2 sessions<\/small><\/li>/
  )
})

test('the graph says when a plan was worked on, and which plans focused sessions shared', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE graph_node (id, kind, label, file); CREATE TABLE graph_link (from_id, to_id, kind, label, ts)'
  )
  const plan = db.prepare("INSERT INTO graph_node VALUES (?, 'plan', ?, ?)")
  plan.run('p1', 'Blog', 'vault/Projects/blog.md')
  plan.run('p2', 'Theme', 'vault/Projects/theme.md')
  plan.run('p3', 'Taxes', 'vault/Projects/taxes.md')
  plan.run('p4', 'Garden', 'vault/Projects/garden.md')
  const touch = db.prepare(
    "INSERT INTO graph_link VALUES (?, ?, 'touched', '', ?)"
  )
  touch.run('s1', 'p1', '2026-12-15T10:00:00Z')
  touch.run('s1', 'p2', '2026-12-15T10:00:00Z')
  touch.run('s2', 'p1', '2026-12-01T10:00:00Z')
  touch.run('s2', 'p2', '2026-12-01T10:00:00Z')
  for (const p of ['p1', 'p2', 'p3', 'p4'])
    touch.run('s3', p, '2026-12-16T10:00:00Z')
  touch.run('s4', 'p3', '2026-12-16T09:00:00Z')
  touch.run('s4', 'p1', '2026-12-16T09:00:00Z')
  const blog = plan_activity(db, '2026-12-16T12:00:00Z').get(
    'vault/Projects/blog.md'
  )
  assert.equal(blog.sessions, 3)
  assert.equal(blog.week, 2)
  assert.equal(blog.last, '2026-12-16T09:00:00Z')
  assert.deepEqual(blog.days.slice(-2), [1, 1])
  assert.deepEqual(blog.together, [
    { title: 'Theme', file: 'vault/Projects/theme.md', shared: 2 }
  ])
})

test('a sparkline draws a bar per day, the busiest day full height', () => {
  const svg = sparkline([0, 1, 2])
  assert.match(svg, /<rect x="0" y="19" width="4" height="1" data-empty="" \/>/)
  assert.match(svg, /<rect x="12" y="0" width="4" height="20" rx="1" \/>/)
})

test('finished plans and waiting clippings show as work cards', () => {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-'))
  try {
    mkdirSync(join(root, 'vault/Archive/Projects'), { recursive: true })
    mkdirSync(join(root, 'vault/Clippings'), { recursive: true })
    mkdirSync(join(root, 'vault/Resources/AI'), { recursive: true })
    mkdirSync(join(root, 'vault/Projects/graph-memory'), { recursive: true })
    writeFileSync(
      join(root, 'vault/Archive/Projects/a-plan.md'),
      '---\narchived: 2026-12-14\nitemid: "/+1/projects/1"\n---\n# A Plan\n'
    )
    writeFileSync(
      join(root, 'vault/Clippings/A Clip.md'),
      '---\nitemid: "/+1/sources/1"\nsource: "https://example.com/a"\ntags:\n  - "clippings"\n---\n# A Clip\n'
    )
    writeFileSync(
      join(root, 'vault/Projects/graph-memory/clippings-sort.html'),
      '<article><span itemprop="name">A Clip</span><span itemprop="file">Clippings/A Clip.md</span><span itemprop="folder">Resources/AI</span><span itemprop="confidence">0.72</span><span itemprop="status">ask</span></article>'
    )
    assert.deepEqual(
      finished(root).map(plan => [plan.title, plan.archived, plan.itemid]),
      [['A Plan', '2026-12-14', '/+1/projects/1']]
    )
    const waiting = waiting_clippings(root)
    assert.deepEqual(
      waiting.map(clip => [clip.title, clip.folder, clip.confidence]),
      [['A Clip', 'Resources/AI', 0.72]]
    )

    const html = render_dashboard([], '2026-12-16T12:00:00Z', {
      finished: finished(root),
      waiting
    })
    assert.match(html, /data-kind="waiting"/)
    assert.match(html, /<small>1 clipping needs a folder<\/small>/)
    assert.match(html, /data-action="file-clippings">File clippings<\/a>/)
    assert.match(
      html,
      /<a href="\/vault\/\+1\/sources\/1" itemprop="name">A Clip<\/a> <small>72% → Resources\/AI<\/small>/
    )
    assert.match(html, /data-kind="finished"/)
    assert.match(
      html,
      /<time itemprop="dateCreated" datetime="2026-12-14">2026-12-14<\/time> <a href="\/vault\/\+1\/projects\/1" itemprop="name">A Plan<\/a>/
    )
    assert.equal(html.match(/data-action="discuss"/g).length, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('plan cards show graph-linked notes, and a clipping source comes from the graph', async () => {
  const { plan_notes, note_sources } =
    await import('../../src/dashboard/build.js')
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE graph_node (id, kind, label, file); CREATE TABLE graph_link (from_id, to_id, kind, label, ts)'
  )
  const node = db.prepare('INSERT INTO graph_node VALUES (?, ?, ?, ?)')
  node.run('/+1/projects/1', 'plan', 'Blog', 'vault/Projects/blog.md')
  node.run('/+1/sources/1', 'clipping', 'Hugo', 'vault/Resources/AI/hugo.md')
  node.run('https://gohugo.io', 'source', 'gohugo.io', null)
  db.prepare('INSERT INTO graph_link VALUES (?, ?, ?, ?, ?)').run(
    '/+1/projects/1',
    '/+1/sources/1',
    'related',
    'Hugo',
    null
  )
  db.prepare('INSERT INTO graph_link VALUES (?, ?, ?, ?, ?)').run(
    '/+1/sources/1',
    'https://gohugo.io',
    'sourced',
    null,
    null
  )
  const links = plan_notes(db).get('vault/Projects/blog.md')
  assert.deepEqual(
    links.map(note => [note.title, note.kind, note.itemid]),
    [['Hugo', 'clipping', '/+1/sources/1']]
  )
  assert.equal(note_sources(db).get('/+1/sources/1'), 'https://gohugo.io')
  const html = render_dashboard(
    [
      {
        title: 'Blog',
        itemid: '/+1/projects/1',
        changed: '2026-12-16T10:00:00Z',
        nodes: { total: 2, open: 1 },
        next: { id: 'b1', goal: 'Publish' },
        reading: [],
        links: links.map(note => ({
          ...note,
          source: note_sources(db).get(note.itemid) ?? ''
        })),
        worked: {
          sessions: 0,
          week: 0,
          last: '',
          days: Array(14).fill(0),
          together: []
        }
      }
    ],
    '2026-12-16T12:00:00Z'
  )
  assert.match(html, /<h3>Linked notes<\/h3>/)
  assert.match(html, /href="\/vault\/\+1\/sources\/1" itemprop="name">Hugo/)
  assert.match(html, /href="https:\/\/gohugo\.io">gohugo\.io/)
})
