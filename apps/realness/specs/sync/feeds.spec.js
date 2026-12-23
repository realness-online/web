/** f3: Dashboard feeds from the graph: by site, by topic, and gone quiet. */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { read_items } from '#root/lib/items.js'
import { feeds_from, note_preview, person_feeds } from '#root/src/sync/feeds.js'

const NOW = Date.parse('2026-12-21')

it('f3: sites group notes, newest first, and skip github.com and singles', () => {
  const { source } = feeds_from({
    sourced: [
      ['www.youtube.com', '/n/1', 'Old', '2020-01-01'],
      ['youtube.com', '/n/2', 'New', '2026-01-01'],
      ['github.com', '/n/3', 'Repo', '2026-01-01'],
      ['github.com', '/n/4', 'Repo 2', '2026-01-01'],
      ['once.com', '/n/5', 'Once', '2026-01-01']
    ],
    tagged: [],
    now: NOW
  })
  assert.deepEqual(
    source.map(group => [
      group.name,
      group.count,
      group.notes.map(note => note.title)
    ]),
    [['youtube.com', 2, ['New', 'Old']]]
  )
})

it('f3: topics drop noise tags and small groups; quiet topics had nothing for a year', () => {
  const tag = (name, n, ts) =>
    Array.from({ length: n }, (_, i) => [
      `tag:${name}`,
      `/${name}/${i}`,
      `${name} ${i}`,
      ts
    ])
  const { topic, quiet } = feeds_from({
    sourced: [],
    tagged: [
      ...tag('svg', 5, '2020-10-23'),
      ...tag('rust', 3, '2026-12-01'),
      ...tag('reference', 9, '2026-12-01'),
      ...tag('tiny', 2, '2026-12-01')
    ],
    now: NOW
  })
  assert.deepEqual(
    topic.map(group => group.name),
    ['svg', 'rust']
  )
  assert.deepEqual(
    quiet.map(group => [group.name, group.last]),
    [['svg', '2020-10-23']]
  )
})

it('f3: a note preview reads a cardlink, an image, or its first prose line', () => {
  const card = note_preview(
    '---\ntitle: A\n---\n\n```cardlink\nurl: https://news.ycombinator.com/item?id=1\ntitle: "A title"\nhost: news.ycombinator.com\ndescription: "A short line"\n```\n'
  )
  assert.deepEqual(card, {
    image: '',
    description: 'A short line',
    host: 'news.ycombinator.com'
  })
  const youtube = note_preview(
    '---\ntitle: T\nsource: "https://www.youtube.com/watch?v=x"\n---\n\n2025-01-21 15:06:16\n\nhttps://www.youtube.com/watch?v=x\n\n![](https://i.ytimg.com/vi/x/maxresdefault.jpg)\n\n1. ) hanging on a pull up bar\n'
  )
  assert.equal(youtube.image, 'https://i.ytimg.com/vi/x/maxresdefault.jpg')
  assert.equal(youtube.description, 'hanging on a pull up bar')
  assert.equal(youtube.host, 'youtube.com')
  const watched = note_preview(
    '---\ntitle: A talk\nsource: "https://www.youtube.com/watch?v=abc123"\ndescription: "A talk - by someone on YouTube"\n---\n\n![](https://www.youtube.com/watch?v=abc123)\n'
  )
  assert.equal(watched.image, 'https://i.ytimg.com/vi/abc123/hqdefault.jpg')
  assert.equal(watched.description, '')
})

it('f3: person feeds reads the preview of each shown note from storage', async () => {
  const graphs = {
    query: async (_key, cypher) => ({
      rows: cypher.includes('SOURCED')
        ? [
            [
              'news.ycombinator.com',
              '/+1/sources/1',
              'Antimemetics',
              '2026-12-01',
              'people/+1/vault/a.md'
            ],
            [
              'news.ycombinator.com',
              '/+1/sources/2',
              'Other',
              '2026-11-01',
              'people/+1/vault/b.md'
            ]
          ]
        : []
    })
  }
  const read_note = async file =>
    file === 'people/+1/vault/a.md'
      ? '---\ntitle: Antimemetics\n---\n\n```cardlink\nurl: https://news.ycombinator.com/item?id=1\ntitle: "Antimemetics"\nhost: news.ycombinator.com\ndescription: "A short line"\n```\n'
      : '---\ntitle: Other\n---\n\nA first line of prose.\n'
  const html = await person_feeds({ graphs, owner: '+1', read_note })
  const rows = read_items(html, 'feed-note')
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.map(row => [row.itemid, row.description, row.host]),
    [
      ['/+1/sources/1', 'A short line', 'news.ycombinator.com'],
      ['/+1/sources/2', 'A first line of prose.', '']
    ]
  )
})
