/**
 * r1: a large upload goes up as Cloud Storage resumable chunks. A dropped
 * chunk resumes from the bucket's committed offset and lands with the same
 * checksum as the bytes it sent.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { create_gcs } from '../../src/can/gcs.js'
import { version_of } from '../../src/files/version.js'

const MIB = 1024 * 1024
const body = Buffer.alloc(3 * MIB, 97)
const session_uri = 'https://storage.googleapis.com/upload/session-1'

const bucket_fake = (t, { drop = new Set() }) => {
  const calls = []
  const attempts = new Map()
  const uploaded = []
  let open = null
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const target = String(url)
    calls.push({ url: target, init })
    if (target.includes('/storage/v1/b/b/o/') && !init.method)
      return new Response('', { status: 404 })
    if (init.method === 'POST' && target.includes('uploadType=resumable')) {
      open = JSON.parse(init.body)
      return new Response('', {
        status: 200,
        headers: { location: session_uri }
      })
    }
    if (target !== session_uri) throw new Error(`unexpected URL ${target}`)
    const range = init.headers['content-range']
    if (range === `bytes */${open ? body.length : 0}`) {
      return new Response('', {
        status: 308,
        headers: uploaded.length
          ? {
              range: `bytes=0-${uploaded.reduce((n, part) => n + part.length, 0) - 1}`
            }
          : {}
      })
    }
    const [, start, end] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)
    const key = Number(start)
    if (drop.has(Number(start))) {
      attempts.set(key, (attempts.get(key) ?? 0) + 1)
      if (attempts.get(key) <= 2) throw new Error('fetch failed')
    }
    const sent = Buffer.from(init.body)
    uploaded.push(sent)
    const done = Number(end) + 1 >= body.length
    return new Response(done ? JSON.stringify({ generation: '1' }) : '', {
      status: done ? 200 : 308,
      ...(done
        ? { headers: { 'content-type': 'application/json' } }
        : { headers: { range: `bytes=0-${Number(end)}` } })
    })
  })
  return {
    calls,
    uploaded: () => Buffer.concat(uploaded),
    resource: () => open
  }
}

it('r1: a dropped large upload resumes from its committed offset', async t => {
  const fake = bucket_fake(t, { drop: new Set([MIB]) })
  const store = create_gcs({
    bucket: 'b',
    token: async () => 't'
  })
  const version = await store.put('work/big.bin', body)
  assert.equal(version, await version_of(body))
  assert.deepEqual(fake.uploaded(), body)
  assert.equal(fake.resource().metadata.version, version)
  assert.ok(
    fake.calls.some(call =>
      String(call.init.headers['content-range']).startsWith('bytes */')
    )
  )
  const chunks = fake.calls.filter(call =>
    String(call.init.headers['content-range']).includes('/')
  )
  assert.ok(chunks.length >= 3)
})
