import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { piece_of } from '#root/src/can/hash-index.js'
import { entries_of, page_of } from '#root/src/can/index-page.js'

const entries = {
  abc: ['people/+1/vault/a.md', 'people/+1/vault/b.md'],
  def: ['people/+1/vault/c.md']
}

it('a piece is a page, and reads back as the same entries', () => {
  const page = page_of(entries)
  assert.match(page, /^<!doctype html>/)
  assert.match(page, /itemtype="\/hash"/)
  assert.deepEqual(entries_of(page), entries)
})

it('a page holds one item per key, escaped', () => {
  const page = page_of({ abc: ['people/+1/vault/<a>.md'] })
  assert.match(page, /people\/\+1\/vault\/&lt;a&gt;\.md/)
  assert.equal(page.match(/itemtype="\/hash"/g).length, 1)
})

it('a piece written as JSON before this change still reads', () => {
  assert.deepEqual(entries_of(JSON.stringify(entries)), entries)
})

it('a piece of another shape reads as no entries', () => {
  assert.deepEqual(entries_of('{"generation":"1"}'), {})
  assert.deepEqual(entries_of(''), {})
})

it('the disk writes a page and finds the key in it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'index-page-'))
  try {
    const store = disk(root)
    await store.put('people/+1/vault/a.html', '<p>a</p>')
    const version = (await store.get('people/+1/vault/a.html')).version
    const piece = join(root, '.index', piece_of('people/+1/', version))
    assert.equal(
      (await readFile(piece, 'utf8')).startsWith('<!doctype html>'),
      true
    )
    assert.deepEqual(await store.find('people/+1/', version), [
      'people/+1/vault/a.html'
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('an old JSON piece is read once, then replaced by a page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'index-page-'))
  try {
    const store = disk(root)
    await store.put('people/+1/vault/a.html', '<p>a</p>')
    const version = (await store.get('people/+1/vault/a.html')).version
    const base = piece_of('people/+1/', version).replace(/\.html$/, '')
    const piece = join(root, '.index', `${base}.html`)
    const legacy = join(root, '.index', `${base}.json`)
    await rm(piece)
    await mkdir(dirname(legacy), { recursive: true })
    await writeFile(
      legacy,
      JSON.stringify({ [version]: ['people/+1/vault/old.md'] })
    )
    assert.deepEqual(await store.find('people/+1/', version), [
      'people/+1/vault/old.md'
    ])
    await store.delete('people/+1/vault/a.html')
    const files = await readdir(join(root, '.index', 'people/+1/')).catch(
      () => []
    )
    assert.deepEqual(
      files.filter(name => name.startsWith(base)),
      []
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
