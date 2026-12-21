/**
 * m1: a write, a move, and a delete keep the itemid map true.
 */
import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { disk } from '../../src/can/disk.js'
import { store_of } from '../../src/can/store.js'
import { read_sync_hash, SYNC_HASH } from '../../src/can/marks.js'

const A = '+14155550001'
const ID = `/${A}/projects/1`
const dirs = []
after(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })))

const store = () => {
  const root = mkdtempSync(join(tmpdir(), 'itemids-'))
  dirs.push(root)
  return store_of(disk(root), { marks: true, wait: 60_000 })
}

const plan = id => `---\nitemid: "${id}"\n---\n\n# Plan\n`
const key = name => `people/${A}/vault/${name}`

it('a written note names its file', async () => {
  const storage = store()
  await storage.put(key('Projects/a.md'), plan(ID))
  assert.deepEqual(await storage.paths_of(A, ID), [key('Projects/a.md')])
})

it('a moved note names its new file only', async () => {
  const storage = store()
  await storage.put(key('Projects/a.md'), plan(ID))
  await storage.put(key('Archive/Projects/a.md'), plan(ID))
  await storage.delete(key('Projects/a.md'))
  assert.deepEqual(await storage.paths_of(A, ID), [
    key('Archive/Projects/a.md')
  ])
})

it('a deleted note leaves the map', async () => {
  const storage = store()
  await storage.put(key('Projects/a.md'), plan(ID))
  await storage.delete(key('Projects/a.md'))
  assert.deepEqual(await storage.paths_of(A, ID), [])
})

it('a note that changes its itemid moves in the map', async () => {
  const storage = store()
  await storage.put(key('a.md'), plan(ID))
  await storage.put(key('a.md'), plan(`/${A}/projects/2`))
  assert.deepEqual(await storage.paths_of(A, ID), [])
  assert.deepEqual(await storage.paths_of(A, `/${A}/projects/2`), [key('a.md')])
})

it('two files with one itemid are both listed', async () => {
  const storage = store()
  await storage.put(key('a.md'), plan(ID))
  await storage.put(key('b.md'), plan(ID))
  assert.deepEqual(await storage.paths_of(A, ID), [key('a.md'), key('b.md')])
})

it('the map stays out of the vault and its folder hashes', async () => {
  const storage = store()
  await storage.put(key('a.md'), plan(ID))
  await storage.flush()
  const { folders } = await storage.list(`people/${A}/vault/`)
  assert.deepEqual(folders, [])
  const page = read_sync_hash(
    (await storage.get(`people/${A}/${SYNC_HASH}`)).body.toString()
  )
  assert.deepEqual(Object.keys(page.folders), ['vault'])
})

it('a rebuild maps files written before the map, and drops what left', async () => {
  const root = mkdtempSync(join(tmpdir(), 'itemids-'))
  dirs.push(root)
  const bytes = disk(root)
  await store_of(bytes).put(key('Projects/old.md'), plan(ID))
  const storage = store_of(bytes, { marks: true, wait: 60_000 })
  await storage.put(key('gone.md'), plan(`/${A}/projects/2`))
  await store_of(bytes).delete(key('gone.md'))
  assert.deepEqual(await storage.paths_of(A, ID), [])
  assert.equal(await storage.rebuild_itemids(A), 1)
  assert.deepEqual(await storage.paths_of(A, ID), [key('Projects/old.md')])
  assert.deepEqual(await storage.paths_of(A, `/${A}/projects/2`), [])
})
