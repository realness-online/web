import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, it } from 'node:test'
import { gzipSync as gzip_sync } from 'node:zlib'
import { out_path } from '#root/lib/output.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import {
  folder_index,
  folder_of,
  match_of
} from '#root/src/sync/folder-index.js'

const dir = out_path('specs', `folder-index-${random_uuid()}`)
after(() => rm(dir, { recursive: true, force: true }))
const storage = store_of(disk(join(dir, 'bucket')))
const SMS = 'orgs/+share-more-stories/'

it('q1: names the shared folder a path sits in', () => {
  assert.equal(folder_of(`${SMS}data/a.html`), SMS)
  assert.equal(folder_of('people/+1/vault/a.md'), null)
})

it('q1: turns a typed question into a forgiving match', () => {
  assert.equal(match_of('Refund, story?'), '"refund" OR "story"*')
  assert.equal(match_of('?? a'), null)
})

it('q1: finds pages by word root, and follows writes and deletes', async () => {
  await storage.put(
    `${SMS}data/one.html`,
    Buffer.from('<article><p>She asked for refunds</p></article>')
  )
  await storage.put(`${SMS}data/two.md`, Buffer.from('A story about a dog'))
  await storage.put(`${SMS}data/three.html`, gzip_sync('refund story'), {
    encoding: 'gzip'
  })
  await storage.put(`${SMS}data/logo.png`, Buffer.from('refund'))
  const index = folder_index(storage)
  const found = await index.search(SMS, 'refund story', 10)
  assert.equal(found[0], `${SMS}data/three.html`)
  assert.deepEqual(found.toSorted(), [
    `${SMS}data/one.html`,
    `${SMS}data/three.html`,
    `${SMS}data/two.md`
  ])
  await storage.put(`${SMS}data/four.html`, Buffer.from('chargeback'))
  await index.changed(`${SMS}data/four.html`)
  assert.deepEqual(await index.search(SMS, 'chargeback', 10), [
    `${SMS}data/four.html`
  ])
  await storage.delete(`${SMS}data/four.html`)
  await index.changed(`${SMS}data/four.html`)
  assert.deepEqual(await index.search(SMS, 'chargeback', 10), [])
})

it("q4: reads a person's packed sessions by scan, and keeps no index for them", async () => {
  const sessions = 'people/+1/vault/Sessions/'
  assert.equal(folder_of(`${sessions}a.html.gz`), null)
  assert.equal(folder_of('people/+1/vault/Projects/a.md'), null)
  await storage.put(
    `${sessions}one.html.gz`,
    gzip_sync('<article><p>We chose the export</p></article>')
  )
  const index = folder_index(storage)
  assert.deepEqual(await index.scan(sessions, 'export', 10), [
    `${sessions}one.html.gz`
  ])
  assert.deepEqual(await index.search(sessions, 'export', 10), [])
})

it('q1: searches only a shared folder', async () => {
  const index = folder_index(storage)
  assert.deepEqual(await index.search('people/+1/', 'refund', 10), [])
  assert.deepEqual(await index.search(`${SMS}data/`, 'refund', 10), [])
})

it('q1: scan reads only a Sessions folder', async () => {
  const index = folder_index(storage)
  assert.deepEqual(await index.scan(SMS, 'refund', 10), [])
})

it('q4: forget drops a folder index, so the next search reads the pages again', async () => {
  const index = folder_index(storage)
  assert.deepEqual(await index.search(SMS, 'chargeback', 10), [])
  await storage.put(`${SMS}data/five.html`, Buffer.from('chargeback later'))
  assert.deepEqual(await index.search(SMS, 'chargeback', 10), [])
  await index.forget(SMS)
  assert.deepEqual(await index.search(SMS, 'chargeback', 10), [
    `${SMS}data/five.html`
  ])
})

it('q4: scans a big folder batch by batch and stops at the limit', async () => {
  const folder = 'people/+9/vault/Sessions/'
  await Promise.all(
    Array.from({ length: 40 }, (_, at) =>
      storage.put(
        `${folder}${at}.html`,
        Buffer.from(`<p>a quiet day ${at}</p>`)
      )
    )
  )
  let reads = 0
  const counted = {
    walk: (...args) => storage.walk(...args),
    get: path => {
      reads += 1
      return storage.get(path)
    }
  }
  const index = folder_index(counted)
  const hits = await index.scan(folder, 'quiet day', 1)
  assert.equal(hits.length, 1)
  assert.ok(reads <= 32, `read ${reads} pages for one hit`)
  assert.deepEqual(await index.scan(folder, 'nothing here', 5), [])
})

it('q1: warms a shared folder so the first search reads no pages', async () => {
  await storage.put(`${SMS}data/warm.html`, Buffer.from('<p>a warm page</p>'))
  let reads = 0
  const counted = {
    walk: (...args) => storage.walk(...args),
    get: path => {
      reads += 1
      return storage.get(path)
    }
  }
  const index = folder_index(counted)
  await index.warm(SMS)
  const after_warm = reads
  assert.deepEqual(await index.search(SMS, 'warm', 5), [`${SMS}data/warm.html`])
  assert.equal(reads, after_warm)
  await index.warm('people/+1/vault/Projects/')
  assert.equal(reads, after_warm)
})
