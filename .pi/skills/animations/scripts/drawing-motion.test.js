import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync as spawn_sync } from 'node:child_process'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join } from 'node:path'
import { animate, groups_of, moving_layer, start_of } from './drawing-motion.js'

const path = (x, y) => `<path fill="#000" d="M${x} ${y}h4v4Z"/>`
const poster = layers =>
  `<svg viewBox="0 0 512 683"><defs>${layers
    .map(([name, body]) => `<symbol id="${name}">${body}</symbol>`)
    .join('')}</defs><use href="#rocks"/></svg>`

test('reads where a path starts', () => {
  assert.deepEqual(start_of('<path d="M12 30h4Z"/>'), [12, 30])
  assert.deepEqual(start_of('<path d="m5.5,7 1 1Z"/>'), [5.5, 7])
})

test('groups paths by where they sit, the same way every run', () => {
  const points = [
    [0, 0],
    [1, 1],
    [100, 100],
    [101, 99]
  ]
  const first = groups_of(points, 2)
  assert.equal(first.length, 2)
  assert.deepEqual(groups_of(points, 2), first)
  const near = first.find(({ members }) => members.includes(0))
  assert.deepEqual(near.members.sort(), [0, 1])
})

test('moves every path of a layer, in groups', () => {
  const body = [path(0, 0), path(2, 2), path(400, 600), path(402, 601)].join('')
  const moved = moving_layer(body, 'boulders')
  assert.equal((moved.match(/<path/g) ?? []).length, 4)
  assert.match(moved, /animation-name: float/)
  assert.match(moved, /transform-origin: \d+px \d+px/)
})

test('animates a poster and adds its keyframes once', () => {
  const svg = poster([
    ['rocks', path(10, 10) + path(300, 300)],
    ['sand', path(5, 5)]
  ])
  const out = animate(svg)
  assert.equal((out.match(/<style>/g) ?? []).length, 1)
  assert.match(out, /@keyframes drift/)
  assert.match(out, /animation-name: drift/)
  assert.match(out, /animation-name: shimmer/)
  assert.match(out, /prefers-reduced-motion/)
})

test('a poster with no layers is refused with the fix', () => {
  assert.throws(() => animate('<svg viewBox="0 0 16 16"></svg>'), /save the poster from the app/)
})

test('the written poster takes its own itemid, not the source id', () => {
  const scratch = join(import.meta.dirname, '../../../../artifacts/tmp')
  mkdir_sync(scratch, { recursive: true })
  const dir = mkdtemp_sync(join(scratch, 'poster-'))
  const source = join(dir, 'source.svg')
  const out = join(dir, 'moving.svg')
  write_file_sync(
    source,
    `<svg viewBox="0 0 16 16" itemid="/+1/posters/1793921542833"><defs><symbol id="rocks"><path d="M0 0h4v4Z"/></symbol></defs><use href="#rocks"/></svg>`
  )
  const run = spawn_sync(process.execPath, [join(import.meta.dirname, 'drawing-motion.js'), source, out], {
    encoding: 'utf8'
  })
  assert.equal(run.status, 0, run.stderr)
  const written = read_file_sync(out, 'utf8')
  rm_sync(dir, { recursive: true, force: true })
  assert.doesNotMatch(written, /1793921542833"/)
  assert.match(written, /<svg[^>]*itemid="\/\+1\/posters\/\d+"/)
})
