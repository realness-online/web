import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import {
  apply_subject_shapes,
  apply_subjects,
  keys_to_mask,
  merge_subjects,
  suggest_subjects,
  unnamed_objects,
  mask_to_keys,
  read_paths,
  read_subjects,
  write_subjects
} from './subjects.js'

const models = join(import.meta.dirname, '../../../../artifacts/poster-node/package.json')
const no_models = (() => {
  try {
    createRequire(models).resolve('sharp')
    return false
  } catch {
    return 'needs the actor model packages'
  }
})()

const W = 40
const H = 20
const ITEMID = '/+1/posters/1'

const POSTER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" itemid="${ITEMID}"><defs></defs><g><use href="#sand"/></g><symbol id="sand" viewBox="0 0 ${W} ${H}"><path d="M0 0h10v10H0z" fill="#111"/><path d="M20 0h10v10H20z" fill="#222"/></symbol><symbol id="rocks" viewBox="0 0 ${W} ${H}"><path d="M0 10h40v10H0z" fill="#333"/></symbol></svg>`

/** A mask with 1 inside the given box. */
const box_mask = (x0, y0, x1, y1) => {
  const mask = new Uint8Array(W * H)
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * W + x] = 1
  return mask
}

test('a mask becomes the shapes it is mostly made of', { skip: no_models }, async () => {
  const keys = await mask_to_keys(POSTER, box_mask(0, 0, 10, 10), W, H)
  assert.deepEqual(keys, ['sand:0'])
})

test('a shape at the edge of a mask is left to the recipe', { skip: no_models }, async () => {
  const keys = await mask_to_keys(POSTER, box_mask(0, 0, 10, 10), W, H, { coverage: 1.1 })
  assert.deepEqual(keys, [])
})

test('shapes become the mask they paint', { skip: no_models }, async () => {
  const painted = await keys_to_mask(POSTER, ['sand:1', 'rocks:0'], W, H)
  assert.deepEqual(
    painted,
    box_mask(20, 0, 30, 10).map((v, i) => v | box_mask(0, 10, 40, 20)[i])
  )
})

test('a subject round-trips through the poster metadata', () => {
  const subjects = [
    { id: '1', name: 'Rolling Boulder', by: 'recipe', keys: ['sand:0', 'rocks:1'] },
    { id: '2', name: '?', by: '', keys: ['gravel:200'] }
  ]
  const written = write_subjects(POSTER, ITEMID, subjects)
  assert.deepEqual(read_subjects(written, ITEMID), subjects)
})

test('writing subjects again replaces the ones before', () => {
  const once = write_subjects(POSTER, ITEMID, [{ id: '1', name: 'A', keys: ['sand:0'] }])
  const twice = write_subjects(once, ITEMID, [{ id: '2', name: 'B', keys: ['rocks:0'] }])
  assert.deepEqual(read_subjects(twice, ITEMID), [{ id: '2', name: 'B', by: '', keys: ['rocks:0'] }])
  assert.equal(twice.match(/itemprop="subject"/g).length, 1)
})

test('an empty subject list leaves no metadata behind', () => {
  const written = write_subjects(POSTER, ITEMID, [{ id: '1', name: 'A', keys: ['sand:0'] }])
  assert.doesNotMatch(write_subjects(written, ITEMID, []), /<metadata>/)
})

test('paths are named by layer and their place in it', () => {
  assert.deepEqual(
    read_paths(POSTER).map(path => path.key),
    ['sand:0', 'sand:1', 'rocks:0']
  )
})
test('the recipe proposes one subject per object it can name', { skip: no_models }, async () => {
  const masks = [box_mask(0, 0, 10, 10), box_mask(20, 0, 30, 10), box_mask(0, 10, 40, 20)]
  const objects = [
    { mask: 0, id: 'car-1', name: 'car', px: 100 },
    { mask: 1, id: 'car-2', name: '?', px: 100 },
    { mask: 2, id: 'road-1', name: '?', px: 100 }
  ]
  const subjects = await suggest_subjects(POSTER, objects, masks, W, H, { min_px: 200 })
  assert.deepEqual(
    subjects.map(s => [s.id, s.name]),
    [['car-1', 'car']]
  )
})

test('a small unnamed object waits for no one', async () => {
  const masks = [box_mask(0, 0, 10, 10)]
  const subjects = await suggest_subjects(POSTER, [{ mask: 0, id: 'x', name: '?', px: 100 }], masks, W, H, {
    min_px: 200
  })
  assert.deepEqual(subjects, [])
})

test('a name picked with the pen lands on its own object', () => {
  const names = [
    { mask: 0, name: 'car', by: 'box', px: 100 },
    { mask: 1, name: '?', by: null, px: 100 }
  ]
  const objects = [
    { id: 'car-1', mask: 0 },
    { id: 'car-2', mask: 1 }
  ]
  const subjects = [{ id: 'car-2', name: 'dumpster', keys: ['sand:1'] }]
  const { names: after, changed } = apply_subjects(names, subjects, objects)
  assert.deepEqual(
    after.map(n => [n.name, n.by]),
    [
      ['car', 'box'],
      ['dumpster', 'pen']
    ]
  )
  assert.deepEqual(changed, [1])
})

test('a subject with no object behind it names nothing', () => {
  const names = [{ mask: 0, name: '?', by: null, px: 100 }]
  const { names: after, changed } = apply_subjects(
    names,
    [{ id: 'mine', name: 'Boulder', keys: ['rocks:0'] }],
    [{ id: 'car-1', mask: 0 }]
  )
  assert.deepEqual(
    after.map(n => n.name),
    ['?']
  )
  assert.deepEqual(changed, [])
})

test('the gate names the objects still waiting for a person', () => {
  assert.deepEqual(
    unnamed_objects([
      { mask: 3, name: '?', px: 2000 },
      { mask: 4, name: '?', px: 10 },
      { mask: 5, name: 'car', px: 2000 }
    ]),
    [3]
  )
})

test('proposing again keeps the names the person wrote', () => {
  const kept = [{ id: 'car-1', name: 'car', by: '', keys: ['sand:0'] }]
  const proposed = [
    { id: 'car-1', name: 'car', by: 'recipe', keys: ['sand:1'] },
    { id: 'car-2', name: '?', by: 'recipe', keys: ['sand:1'] }
  ]
  assert.deepEqual(merge_subjects(kept, proposed), [
    { id: 'car-1', name: 'car', by: '', keys: ['sand:0'] },
    { id: 'car-2', name: '?', by: 'recipe', keys: ['sand:1'] }
  ])
})

test('a subject the person drew is never proposed away', () => {
  const kept = [{ id: 'mine', name: 'Boulder', by: '', keys: ['rocks:0'] }]
  assert.deepEqual(merge_subjects(kept, [{ id: 'car-1', name: 'car', by: 'recipe', keys: ['sand:0'] }]), [
    { id: 'mine', name: 'Boulder', by: '', keys: ['rocks:0'] },
    { id: 'car-1', name: 'car', by: 'recipe', keys: ['sand:0'] }
  ])
})

test('the shapes the pen picks become the object mask', { skip: no_models }, async () => {
  const masks = [box_mask(0, 0, 10, 10), new Uint8Array(W * H)]
  const objects = [
    { id: 'car-1', mask: 0 },
    { id: 'car-2', mask: 1 }
  ]
  const subjects = [
    { id: 'car-1', name: 'car', by: '', keys: ['sand:1'] },
    { id: 'car-2', name: 'dumpster', by: '', keys: ['rocks:0'] }
  ]
  const { masks: after, changed } = await apply_subject_shapes(subjects, objects, POSTER, masks, W, H)
  assert.deepEqual(changed, [0, 1])
  assert.deepEqual(after[0], box_mask(20, 0, 30, 10))
  assert.deepEqual(after[1], box_mask(0, 10, 40, 20))
})

test('an object outside any subject keeps the recipe mask', async () => {
  const masks = [box_mask(0, 0, 10, 10)]
  const { masks: after, changed } = await apply_subject_shapes(
    [{ id: 'mine', name: 'Rock', by: '', keys: ['rocks:0'] }],
    [{ id: 'car-1', mask: 0 }],
    POSTER,
    masks,
    W,
    H
  )
  assert.deepEqual(changed, [])
  assert.deepEqual(after[0], masks[0])
})

test('a subject whose shapes paint nothing leaves its object alone', async () => {
  const masks = [box_mask(0, 0, 10, 10)]
  const { changed } = await apply_subject_shapes(
    [{ id: 'car-1', name: 'car', by: '', keys: ['gravel:99'] }],
    [{ id: 'car-1', mask: 0 }],
    POSTER,
    masks,
    W,
    H
  )
  assert.deepEqual(changed, [])
})

test('a subject the recipe proposed never replaces a mask on its own', async () => {
  const masks = [box_mask(0, 0, 10, 10)]
  const objects = [{ id: 'car-1', mask: 0 }]
  const { changed } = await apply_subject_shapes(
    [{ id: 'car-1', name: 'car', by: 'recipe', keys: ['sand:1'] }],
    objects,
    POSTER,
    masks,
    W,
    H
  )
  assert.deepEqual(changed, [])
})
