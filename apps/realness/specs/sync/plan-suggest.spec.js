import assert from 'node:assert/strict'
import { it } from 'node:test'
import { pair_key, rank_pairs } from '#root/src/sync/plan-suggest.js'

const titles = new Map([
  ['/+1/a', 'Alpha'],
  ['/+1/b', 'Beta'],
  ['/+1/c', 'Gamma']
])

it('k7: ranks plan pairs by shared sessions and notes, with reasons', () => {
  const pairs = rank_pairs({
    touched: [
      ['s1', '/+1/a'],
      ['s1', '/+1/b'],
      ['s2', '/+1/a'],
      ['s2', '/+1/c']
    ],
    related: [
      ['/+1/a', '/+1/n', 'note', 'Shared note'],
      ['/+1/c', '/+1/n', 'note', 'Shared note']
    ],
    titles
  })
  assert.deepEqual(
    pairs.map(({ a, b, sessions, notes, score }) => [
      a,
      b,
      sessions,
      notes,
      score
    ]),
    [
      ['/+1/a', '/+1/c', 1, ['Shared note'], 3],
      ['/+1/a', '/+1/b', 1, [], 1]
    ]
  )
  assert.equal(pairs[0].a_title, 'Alpha')
})

it('k7: skips pairs already linked, either way, and pairs skipped before', () => {
  const touched = [
    ['s1', '/+1/a'],
    ['s1', '/+1/b'],
    ['s1', '/+1/c']
  ]
  const pairs = rank_pairs({
    touched,
    related: [['/+1/b', '/+1/a', 'plan', 'Alpha']],
    titles,
    skipped: new Set([pair_key('/+1/c', '/+1/b')])
  })
  assert.deepEqual(
    pairs.map(({ a, b }) => [a, b]),
    [['/+1/a', '/+1/c']]
  )
})

it('k7: a pair with a plan no longer in the vault is left out', () => {
  const pairs = rank_pairs({
    touched: [
      ['s1', '/+1/a'],
      ['s1', '/+1/gone']
    ],
    related: [],
    titles
  })
  assert.deepEqual(pairs, [])
})
