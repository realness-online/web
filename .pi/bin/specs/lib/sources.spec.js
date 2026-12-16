import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import {
  kind_of,
  list_sources,
  poster_paths_for,
  read_posters,
  slices_of,
  source_of,
  with_source
} from '../../lib/sources.js'

it('kind_of sorts images, videos, and the rest', () => {
  assert.equal(kind_of('a/b/Photo.JPG'), 'image')
  assert.equal(kind_of('x.webp'), 'image')
  assert.equal(kind_of('clip.mov'), 'video')
  assert.equal(kind_of('scene.blend'), 'other')
  assert.equal(kind_of('noext'), 'other')
})

it('list_sources walks nested folders, skips dotfiles, sorts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-test-'))
  try {
    fs.mkdirSync(path.join(root, 'b'))
    fs.writeFileSync(path.join(root, 'b', 'two.png'), '')
    fs.writeFileSync(path.join(root, 'a.mov'), '')
    fs.writeFileSync(path.join(root, '.DS_Store'), '')
    fs.mkdirSync(path.join(root, '.hidden'))
    fs.writeFileSync(path.join(root, '.hidden', 'x.png'), '')
    const found = list_sources(root)
    assert.deepEqual(
      found.map(({ rel, kind }) => [rel, kind]),
      [
        ['a.mov', 'video'],
        [path.join('b', 'two.png'), 'image']
      ]
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('poster_paths_for keeps the source extension in the name', () => {
  const jpg = poster_paths_for('/out', 'dir/a.jpg')
  const png = poster_paths_for('/out', 'dir/a.png')
  assert.equal(jpg.svg, '/out/dir/a.jpg.svg')
  assert.notEqual(jpg.svg, png.svg)
})

it('slices_of splits evenly and never makes empty slices', () => {
  assert.deepEqual(slices_of([1, 2, 3, 4, 5], 2), [
    [1, 2, 3],
    [4, 5]
  ])
  assert.deepEqual(slices_of([1, 2], 6), [[1], [2]])
  assert.deepEqual(slices_of([], 3), [[]])
})

it('a poster carries its source facts as microdata and reads them back', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'posters-'))
  try {
    const facts = { source: 'dir/a "b" & c.jpg', sha256: 'abc123', bytes: 42 }
    const svg = with_source('<svg itemscope itemid="/+1/posters/2"><g/></svg>', facts)
    assert.match(svg, /^<svg itemscope itemid="\/\+1\/posters\/2"><meta itemprop="source"/)
    assert.deepEqual(source_of(svg), facts)
    fs.mkdirSync(path.join(root, 'dir'))
    fs.writeFileSync(path.join(root, 'dir/a.jpg.svg'), svg)
    fs.writeFileSync(path.join(root, 'notes.txt'), 'x')
    const [poster, ...rest] = read_posters(root)
    assert.equal(rest.length, 0)
    assert.equal(poster.poster, path.join('dir', 'a.jpg.svg'))
    assert.equal(poster.sha256, 'abc123')
    assert.equal(poster.svg_bytes, Buffer.byteLength(svg))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
