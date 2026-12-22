/**
 * The JSON API, answered by a fake fetch. No bucket, no credentials:
 * `create_gcs` takes its bucket and token, and reaches the network only
 * through `fetch`, so every status and page shape is reachable here.
 *
 * The real-bucket contract lives in gcs.test.js and skips without
 * GCS_TEST_BUCKET.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync as gzip_sync } from 'node:zlib'
import { create_gcs, metadata_token } from '../../src/can/gcs.js'
import { version_of } from '../../src/files/version.js'

const store = (over = {}) =>
  create_gcs({ bucket: 'b', token: async () => 't', ...over })

/** Answer each call from `handler`, and record what was asked. */
const routed_fetch = (t, handler) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return handler(String(url), init)
  })
  return calls
}

const reply = (body, { status = 200, headers = {} } = {}) =>
  new Response(body, { status, headers })

const json = (value, options) => reply(JSON.stringify(value), options)

/** The upload requests, past the head a put reads first. */
const uploads = calls =>
  calls.filter(call => call.url.includes('uploadType=multipart'))

const list_page = (items, { prefixes, nextPageToken } = {}) =>
  json({ items, prefixes, nextPageToken })

const item = name => ({ name })

/** The object resource `head` reads before a get, a guarded write, or a stat. */
const object = (over = {}) =>
  json({ generation: '7', metadata: { version: 'v1' }, ...over })

it('get pins the media read to the generation it read, and 404 is absence', async t => {
  const calls = routed_fetch(t, url =>
    url.includes('alt=media')
      ? reply('body-bytes')
      : object({ metadata: { sold: 'true', size: '10', version: 'v1' } })
  )
  const got = await store().get('people/+1/a.md')
  assert.equal(got.body.toString('utf8'), 'body-bytes')
  assert.equal(got.version, 'v1')
  assert.deepEqual(got.meta, { sold: 'true' })
  assert.match(
    calls[0].url,
    /\?fields=generation,metageneration,contentEncoding,crc32c,metadata$/
  )
  assert.match(
    calls[1].url,
    /\/o\/people%2F%2B1%2Fa\.md\?alt=media&generation=7$/
  )
  assert.equal(calls[0].init.headers.authorization, 'Bearer t')

  routed_fetch(t, () => reply('gone', { status: 404 }))
  assert.equal(await store().get('people/+1/a.md'), null)
})

it('fast get skips the head and returns the body without metadata', async t => {
  const calls = routed_fetch(t, () => reply('body-bytes'))
  const got = await store().get('people/+1/a.md', { fast: true })
  assert.equal(got.body.toString('utf8'), 'body-bytes')
  assert.equal(got.version, null)
  assert.deepEqual(got.meta, {})
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\?alt=media$/)

  routed_fetch(t, () => reply('gone', { status: 404 }))
  assert.equal(await store().get('people/+1/a.md', { fast: true }), null)
})

it('a failed get names the key and carries the status and body', async t => {
  routed_fetch(t, url =>
    url.includes('alt=media')
      ? reply('permission denied', { status: 403 })
      : object()
  )
  await assert.rejects(
    store().get('people/+1/a.md'),
    /gcs get .*: 403 permission denied/
  )
})

it('stat returns the hash, CRC32C for a composed object, or nothing', async t => {
  routed_fetch(t, () => object())
  assert.equal(await store().stat('a.md'), 'v1')

  routed_fetch(t, () => object({ metadata: {}, crc32c: 'c==' }))
  assert.equal(await store().stat('a.md'), 'crc32c-c==')

  routed_fetch(t, () => reply('', { status: 404 }))
  assert.equal(await store().stat('a.md'), null)
})

it('put returns the plain hash and keeps it in the object metadata', async t => {
  const calls = routed_fetch(t, () => json({ generation: '9' }))
  const version = await version_of('x')
  assert.equal(await store().put('people/+1/a.bin', Buffer.from('x')), version)
  assert.match(
    uploads(calls)[0].url,
    /^https:\/\/storage\.googleapis\.com\/upload\/storage\/v1\/b\/b\/o\?/
  )
  assert.match(uploads(calls)[0].url, /uploadType=multipart/)
  assert.equal(uploads(calls)[0].init.method, 'POST')
  const sent = uploads(calls)[0].init.body.toString('latin1')
  assert.match(sent, /"name":"people\/\+1\/a\.bin"/)
  assert.ok(sent.includes(`"metadata":{"version":"${version}"}`))
})

it('put with meta sends it as the object metadata', async t => {
  const calls = routed_fetch(t, () => json({ generation: '1' }))
  await store().put('people/+1/p.bin', Buffer.from('x'), {
    meta: { sold: 'true' }
  })
  assert.match(uploads(calls)[0].url, /uploadType=multipart/)
  assert.match(
    uploads(calls)[0].init.body.toString('latin1'),
    /"metadata":\{"sold":"true","version":"[\w-]{22}"\}/
  )
})

it('text long enough to shrink is stored gzip and the query says so', async t => {
  const calls = routed_fetch(t, () => json({ generation: '1' }))
  await store().put('people/+1/notes.md', '# Notes\n'.repeat(50))
  assert.match(uploads(calls)[0].url, /uploadType=multipart/)
  assert.match(
    uploads(calls)[0].init.body.toString('latin1'),
    /"contentEncoding":"gzip"/
  )
})

it('text too short to shrink is stored as given', async t => {
  const calls = routed_fetch(t, () => json({ generation: '1' }))
  await store().put('people/+1/tiny.md', 'hi')
  const sent = uploads(calls)[0].init.body.toString('latin1')
  assert.doesNotMatch(sent, /contentEncoding/)
  assert.match(sent, /\r\n\r\nhi\r\n--/)
})

it('a body sent gzip is stored as sent, versioned by its plain bytes', async t => {
  const calls = routed_fetch(t, () => json({ generation: '1' }))
  const plain = '<p>packed</p>\n'.repeat(40)
  const packed = gzip_sync(plain)
  const version = await store().put('people/+1/a.html', packed, {
    encoding: 'gzip'
  })
  assert.equal(version, await version_of(plain))
  const sent = uploads(calls)[0].init.body
  assert.match(sent.toString('latin1'), /"contentEncoding":"gzip"/)
  assert.ok(sent.includes(packed))
})

it('if_absent is generation zero; if_version pins the generation it read', async t => {
  const calls = routed_fetch(t, url =>
    url.includes('/upload/') ? json({ generation: '8' }) : object()
  )
  await store().put('a.md', 'x', { if_absent: true })
  await store().put('a.md', 'x', { if_version: 'v1' })
  assert.match(calls[0].url, /ifGenerationMatch=0/)
  assert.match(calls[2].url, /ifGenerationMatch=7/)
})

it('a hash that moved is a conflict before anything is written', async t => {
  const calls = routed_fetch(t, () => object())
  await assert.rejects(
    store().put('a.md', 'x', { if_version: 'old==' }),
    /a\.md changed/
  )
  assert.equal(calls.length, 1)
})

it('a generation that moved between read and write is a conflict', async t => {
  routed_fetch(t, url =>
    url.includes('/upload/') ? reply('precondition', { status: 412 }) : object()
  )
  await assert.rejects(
    store().put('a.md', 'x', { if_version: 'v1' }),
    /a\.md changed/
  )
})

it('an unguarded put that lost a race reads again and writes', async t => {
  let uploaded = 0
  const calls = routed_fetch(t, url => {
    if (!url.includes('/upload/')) return object()
    uploaded += 1
    return uploaded === 1
      ? reply('precondition', { status: 412 })
      : json({ generation: '9' })
  })
  await store().put('a.md', 'x')
  assert.equal(uploads(calls).length, 2)
})

it('compose joins on the server and names every source with the prefix', async t => {
  const calls = routed_fetch(t, () => json({ generation: '5', crc32c: 'c==' }))
  assert.equal(
    await store({ prefix: 'p/' }).compose('a.md', ['one.gz', 'two.gz']),
    'crc32c-c=='
  )
  const sent = JSON.parse(calls[0].init.body)
  assert.deepEqual(sent.sourceObjects, [
    { name: 'p/one.gz' },
    { name: 'p/two.gz' }
  ])
  assert.equal(sent.destination.contentEncoding, 'gzip')
  assert.match(calls[0].url, /\/o\/p%2Fa\.md\/compose$/)
})

it('compose maps its three failure statuses by name', async t => {
  routed_fetch(t, () => reply('', { status: 412 }))
  await assert.rejects(store().compose('a.md', []), /a\.md changed/)

  routed_fetch(t, () => reply('', { status: 404 }))
  await assert.rejects(store().compose('a.md', []), /a\.md changed/)

  routed_fetch(t, () => reply('', { status: 429 }))
  await assert.rejects(store().compose('a.md', []), error => {
    assert.equal(error.code, 'busy')
    return true
  })
})

it('delete ignores a missing object unless a version was expected', async t => {
  const calls = routed_fetch(t, () => reply(null, { status: 204 }))
  await store().delete('a.md')
  assert.equal(calls[0].init.method, 'DELETE')
  assert.doesNotMatch(calls[0].url, /ifGenerationMatch/)

  routed_fetch(t, () => reply('', { status: 404 }))
  await store().delete('a.md')

  routed_fetch(t, () => reply('', { status: 404 }))
  await assert.rejects(
    store().delete('a.md', { if_version: 'v1' }),
    /a\.md changed/
  )

  routed_fetch(t, url =>
    url.includes('ifGenerationMatch') ? reply('', { status: 404 }) : object()
  )
  await assert.rejects(
    store().delete('a.md', { if_version: 'v1' }),
    /a\.md is gone/
  )
})

it('list separates files from folders, strips the scope, and sorts', async t => {
  const calls = routed_fetch(t, () =>
    list_page([item('p/people/+1/b.md'), item('p/people/+1/a.md')], {
      prefixes: ['p/people/+1/sub/']
    })
  )
  assert.deepEqual(await store({ prefix: 'p/' }).list('people/+1'), {
    files: ['a.md', 'b.md'],
    folders: ['sub']
  })
  assert.match(calls[0].url, /prefix=p%2Fpeople%2F%2B1%2F/)
  assert.match(calls[0].url, /delimiter=%2F/)
})

it('list follows nextPageToken to the last page', async t => {
  const pages = [
    list_page([item('p/a.md')], { nextPageToken: 'p2' }),
    list_page([item('p/b.md')])
  ]
  const calls = routed_fetch(t, () => pages.shift())
  assert.deepEqual(await store({ prefix: 'p/' }).list(''), {
    files: ['a.md', 'b.md'],
    folders: []
  })
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /pageToken=p2/)
})

it('walk maps a name to its hash and skips folder markers', async t => {
  routed_fetch(t, () =>
    list_page([
      { name: 'p/a.md', metadata: { version: 'a==' } },
      { name: 'p/sub/', metadata: { version: 'b==' } }
    ])
  )
  assert.deepEqual(await store({ prefix: 'p/' }).walk(''), { 'a.md': 'a==' })
})

it('walk_meta adds size, the last update, and meta', async t => {
  routed_fetch(t, () =>
    list_page([
      {
        name: 'p/a.md',
        size: '2048',
        updated: '2026-10-01T00:00:00Z',
        metadata: { sold: 'true', version: 'a==' }
      }
    ])
  )
  assert.deepEqual(await store({ prefix: 'p/' }).walk_meta(''), {
    'a.md': {
      version: 'a==',
      size: 2048,
      updated: '2026-10-01T00:00:00Z',
      meta: { sold: 'true' }
    }
  })
})

it('walk_meta with a glob sends matchGlob to the list', async t => {
  const calls = routed_fetch(t, () => list_page([]))
  await store({ prefix: 'p/' }).walk_meta('', { glob: '**.md.gz' })
  assert.match(calls[0].url, /matchGlob=\*\*\.md\.gz/)
})

it('a failed listing says which folder failed', async t => {
  routed_fetch(t, () => reply('no such bucket', { status: 404 }))
  await assert.rejects(
    store().list('people'),
    /gcs list people: 404 no such bucket/
  )
})

it('create_gcs refuses a missing bucket, token, or trailing slash', () => {
  assert.throws(() => create_gcs({}), /needs a bucket/)
  assert.throws(() => create_gcs({ bucket: 'b' }), /needs token\(\)/)
  assert.throws(
    () => create_gcs({ bucket: 'b', token: () => 't', prefix: 'p' }),
    /prefix must end in \//
  )
})

it('the metadata token is cached until a minute before it expires', async t => {
  const calls = routed_fetch(t, () =>
    json({ access_token: 'a-token', expires_in: 3600 })
  )
  const token = metadata_token()
  assert.equal(await token(), 'a-token')
  assert.equal(await token(), 'a-token')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.headers['Metadata-Flavor'], 'Google')
})

it('a metadata token refusal names its status', async t => {
  routed_fetch(t, () => reply('', { status: 403 }))
  await assert.rejects(metadata_token()(), /metadata token: 403/)
})

/** o10: adopt answers. `object` is the stored object's head. */
const adopt_fetch = (t, object, { patch_status = 200 } = {}) =>
  routed_fetch(t, (url, init) => {
    if (init.method === 'PATCH') return json({}, { status: patch_status })
    if (url.includes('.index'))
      return init.method === 'POST' ? json({}) : json({}, { status: 404 })
    if (url.includes('alt=media')) return reply('<p>hi</p>')
    return json(object)
  })

it('adopt writes the plain version into metadata, pinned to what it read', async t => {
  const calls = adopt_fetch(t, {
    generation: '7',
    metageneration: '3',
    contentEncoding: 'gzip',
    metadata: { hash: 'firebase', firebaseStorageDownloadTokens: 'tok' }
  })
  const result = await store().adopt('people/+1/statements/index.html')
  const version = await version_of(Buffer.from('<p>hi</p>'))
  assert.deepEqual(result, { version, adopted: true })
  const patch = calls.find(call => call.init.method === 'PATCH')
  assert.match(patch.url, /ifGenerationMatch=7/)
  assert.match(patch.url, /ifMetagenerationMatch=3/)
  assert.deepEqual(JSON.parse(patch.init.body), {
    metadata: { version, size: '9' }
  })
})

it('adopt leaves an object that already has a version', async t => {
  const calls = adopt_fetch(t, {
    generation: '7',
    metageneration: '1',
    metadata: { version: 'ours' }
  })
  assert.deepEqual(await store().adopt('people/+1/a.html'), {
    version: 'ours',
    adopted: false
  })
  assert.equal(calls.filter(call => call.init.method === 'PATCH').length, 0)
})

it('adopt reports a write that landed in between as a conflict', async t => {
  adopt_fetch(
    t,
    { generation: '7', metageneration: '1', metadata: {} },
    { patch_status: 412 }
  )
  await assert.rejects(store().adopt('people/+1/a.html'), { code: 'conflict' })
})

it('adopt on a missing object is null', async t => {
  routed_fetch(t, () => json({}, { status: 404 }))
  assert.equal(await store().adopt('people/+1/gone.html'), null)
})

it('a raw get hands back the stored gzip, packed, without the bucket unzipping it (gz5)', async t => {
  const html = '<symbol>layer</symbol>'
  const stored = gzip_sync(html)
  routed_fetch(t, () =>
    object({ contentEncoding: 'gzip', metadata: { version: 'v1' } })
  )
  const asked = []
  const download = async (url, headers) => {
    asked.push({ url, headers })
    return { status: 200, body: stored }
  }
  const got = await store({ download }).get('people/+1/a.html', { raw: true })
  assert.deepEqual(got.body, stored)
  assert.equal(got.packed, true)
  assert.equal(got.version, 'v1')
  assert.equal(asked[0].headers['accept-encoding'], 'gzip')
  assert.equal(asked[0].headers.authorization, 'Bearer t')
  assert.match(asked[0].url, /\?alt=media&generation=7$/)
})

it('a raw get of an object stored plain reads it as before, not packed', async t => {
  routed_fetch(t, url =>
    url.includes('alt=media') ? reply('plain-bytes') : object()
  )
  const download = async () => assert.fail('plain objects need no raw download')
  const got = await store({ download }).get('people/+1/a.md', { raw: true })
  assert.equal(got.body.toString('utf8'), 'plain-bytes')
  assert.equal(got.packed, false)
})

it('tries a dropped request once more before failing', async t => {
  routed_fetch(t, url =>
    url.includes('alt=media') ? reply('bytes') : object()
  )
  const routed = globalThis.fetch
  let asked = 0
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    asked += 1
    if (asked === 1) throw new TypeError('fetch failed')
    return routed(url, init)
  })
  const got = await store().get('people/+1/a.html')
  assert.equal(got.body.toString('utf8'), 'bytes')
  assert.equal(asked, 3)
})

it('a 401 fetches a fresh token and asks once more', async t => {
  const asked = []
  const token = async ({ fresh = false } = {}) => {
    asked.push(fresh)
    return fresh ? 'new' : 'stale'
  }
  routed_fetch(t, (url, init) =>
    init.headers.authorization === 'Bearer new'
      ? list_page([item('a.md')])
      : reply('Invalid Credentials', { status: 401 })
  )
  assert.deepEqual(Object.keys(await store({ token }).walk('')), ['a.md'])
  assert.deepEqual(asked, [false, true])
})
