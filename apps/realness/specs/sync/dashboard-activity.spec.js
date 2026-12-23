/** Plan activity from the sync graph's session touches. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activity_from } from '../../src/sync/dashboard.js'

test('the graph says when a plan was worked on, and which plans focused sessions shared', () => {
  const blog = 'vault/Projects/blog.md'
  const theme = 'vault/Projects/theme.md'
  const taxes = 'vault/Projects/taxes.md'
  const garden = 'vault/Projects/garden.md'
  const touches = new Map([
    [
      's1',
      new Map([
        [blog, '2026-12-15T10:00:00Z'],
        [theme, '2026-12-15T10:00:00Z']
      ])
    ],
    [
      's2',
      new Map([
        [blog, '2026-12-01T10:00:00Z'],
        [theme, '2026-12-01T10:00:00Z']
      ])
    ],
    [
      's3',
      new Map(
        [blog, theme, taxes, garden].map(file => [file, '2026-12-16T10:00:00Z'])
      )
    ],
    [
      's4',
      new Map([
        [taxes, '2026-12-16T09:00:00Z'],
        [blog, '2026-12-16T09:00:00Z']
      ])
    ]
  ])
  const plans = [
    { file: blog, title: 'Blog' },
    { file: theme, title: 'Theme' },
    { file: taxes, title: 'Taxes' },
    { file: garden, title: 'Garden' }
  ]
  const entry = activity_from(touches, plans, '2026-12-16T12:00:00Z').get(blog)
  assert.equal(entry.sessions, 3)
  assert.equal(entry.week, 2)
  assert.equal(entry.last, '2026-12-16T09:00:00Z')
  assert.deepEqual(entry.days.slice(-2), [1, 1])
  assert.deepEqual(entry.together, [{ title: 'Theme', file: theme, shared: 2 }])
})
