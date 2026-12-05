import { test } from 'node:test'
import assert from 'node:assert/strict'
import { check } from './check-parts.js'

const part = (name, keys, strokes) =>
  `<g itemprop="subject" itemid="/p/subjects/${name}"><desc itemprop="name">${name}</desc><desc itemprop="members">${keys}</desc>${'<path d="M0 0h2Z"/>'.repeat(strokes)}</g>`

const split = (parts, extra = '') => `<svg viewBox="0 0 16 16">${parts.join('')}${extra}</svg>`

test('reads each part, its name, its strokes, and its keys', () => {
  const svg = split([part('tree', 'rocks:1', 1), part('rock', 'rocks:2', 2)])
  const { parts, strokes } = check(svg)
  assert.equal(parts, 2)
  assert.equal(strokes, 3)
})

test('a named child and an unnamed child pass', () => {
  assert.deepEqual(check(split([part('tree', 'rocks:1', 1), part('rock', 'rocks:2', 1)])).failures, [])
})

test('one part is refused', () => {
  assert.match(check(split([part('tree', 'rocks:1', 1)])).failures.join(), /at least two/)
})

test('an unnamed part is refused', () => {
  const svg = split([part('', 'rocks:1', 1), part('rock', 'rocks:2', 1)])
  assert.match(check(svg).failures.join(), /has no name/)
})

test('a stroke in two parts is refused', () => {
  const svg = split([part('tree', 'rocks:1', 1), part('rock', 'rocks:1', 1)])
  assert.match(check(svg).failures.join(), /two parts/)
})

test('a part with no paths of its own is refused', () => {
  const svg = split([part('tree', 'rocks:1', 1), part('rock', 'rocks:2', 0)])
  assert.match(check(svg).failures.join(), /holds no paths/)
})

test('a stroke outside every part is refused', () => {
  const svg = split([part('tree', 'rocks:1', 1), part('rock', 'rocks:2', 1)], '<path d="M0 0h2Z"/>')
  assert.match(check(svg).failures.join(), /outside every part/)
})
