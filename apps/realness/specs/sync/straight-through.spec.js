import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STRAIGHT_BYTES,
  goes_straight,
  vault_place
} from '#root/src/sync/straight-through.js'

test('a4: markdown in the vault, under 1 MB, goes straight through', () => {
  assert.equal(
    goes_straight({ path: '/realness/vault/Projects/a.md', bytes: 10 }),
    true
  )
  assert.equal(
    goes_straight({ path: 'vault/Notes/b.md', bytes: STRAIGHT_BYTES }),
    true
  )
})

test('a4: code, HTML, SVG, big files, and files outside the vault wait', () => {
  for (const path of [
    'vault/Projects/a/run.sh',
    'vault/Projects/a/run.js',
    'vault/a.html',
    'vault/a.svg',
    'work/a.md'
  ])
    assert.equal(goes_straight({ path, bytes: 10 }), false, path)
  assert.equal(
    goes_straight({ path: 'vault/a.md', bytes: STRAIGHT_BYTES + 1 }),
    false
  )
})

test('a4: a path that climbs out of the vault has no place in it', () => {
  assert.equal(vault_place('vault/../AGENTS.md'), null)
  assert.equal(vault_place('vault/Projects/a.md'), 'Projects/a.md')
})
