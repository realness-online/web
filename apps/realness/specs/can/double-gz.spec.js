/**
 * gz3: each `x.html.gz.gz` session folds into `x.html.gz`, losing no row.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync as gzip_sync } from 'node:zlib'
import { fold_double_gz, unpack } from '#root/src/can/double-gz.js'

const S = 'people/+1/vault/Sessions/'
const HEAD =
  '<link rel="stylesheet" href="https://realness.online/style.css">\n'
const row = id =>
  `<article itemscope itemtype="/sessions/message" itemid="/+1/sessions/${id}"></article>\n`

const memory = files => {
  const map = new Map(Object.entries(files))
  return {
    map,
    walk: async () =>
      Object.fromEntries([...map.keys()].map(key => [key, 'v'])),
    get: async key => ({ body: map.get(key) }),
    put: async (key, body) => map.set(key, body),
    delete: async key => map.delete(key)
  }
}

const files = () => ({
  [`${S}a.html.gz`]: gzip_sync(HEAD + row(1)),
  [`${S}a.html.gz.gz`]: gzip_sync(gzip_sync(HEAD + row(1))),
  [`${S}b.html.gz`]: gzip_sync(HEAD + row(1)),
  [`${S}b.html.gz.gz`]: gzip_sync(gzip_sync(HEAD + row(1) + row(2))),
  [`${S}c.html.gz.gz`]: gzip_sync(HEAD + row(1)),
  [`${S}d.html.gz`]: gzip_sync('not a session\n'),
  [`${S}d.html.gz.gz`]: gzip_sync('something else\n'),
  [`${S}other.gz.gz`]: gzip_sync('left alone')
})

it('a dry run sorts every double and writes nothing', async () => {
  const storage = memory(files())
  const result = await fold_double_gz(storage)
  assert.deepEqual(result.same, [`${S}a.html.gz.gz`])
  assert.deepEqual(result.merged, [`${S}b.html.gz.gz`])
  assert.deepEqual(result.renamed, [`${S}c.html.gz.gz`])
  assert.deepEqual(result.kept, [`${S}d.html.gz.gz`])
  assert.equal(storage.map.size, 8)
})

it('a write folds each double into its twin and keeps every row', async () => {
  const storage = memory(files())
  const result = await fold_double_gz(storage, { write: true })
  assert.equal(result.done, 3)
  assert.deepEqual([...storage.map.keys()].sort(), [
    `${S}a.html.gz`,
    `${S}b.html.gz`,
    `${S}c.html.gz`,
    `${S}d.html.gz`,
    `${S}d.html.gz.gz`,
    `${S}other.gz.gz`
  ])
  assert.equal(unpack(storage.map.get(`${S}b.html.gz`)), HEAD + row(1) + row(2))
  assert.equal(unpack(storage.map.get(`${S}c.html.gz`)), HEAD + row(1))
})
