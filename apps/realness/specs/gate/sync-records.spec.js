import assert from 'node:assert/strict'
import { it } from 'node:test'
import { sync_records } from '#root/src/gate/sync-records.js'
import { verify_gate_pass } from '#root/src/sign-on/node/gate-pass.js'

const SECRET = 'a-secret-at-least-thirty-two-bytes-long'

/** A sync that answers each call with `status` and records what it was asked. */
const sync_at = (status, body = '') => {
  const calls = []
  const fetcher = async (url, init) => {
    calls.push({ url, ...init })
    return new Response(status === 404 ? null : body, { status })
  }
  const records = sync_records({
    url: 'https://sync.test/',
    secret: SECRET,
    halo: 'h1',
    fetcher
  })
  return { records, calls }
}

it('needs a sync address, a secret, and a halo', () => {
  assert.throws(
    () => sync_records({ url: '', secret: SECRET, halo: 'h1' }),
    /HALO_PASS_SECRET/
  )
})

it('reads a record with a gate pass, each path part encoded', async () => {
  const { records, calls } = sync_at(200, 'page')
  const found = await records.get('people/+1/a b.html')
  assert.equal(found?.body.toString(), 'page')
  assert.equal(calls[0].url, 'https://sync.test/people/%2B1/a%20b.html')
  assert.equal(calls[0].method, 'GET')
  const pass = calls[0].headers.authorization.replace('Bearer ', '')
  assert.ok(verify_gate_pass(pass, SECRET))
})

it('a missing record is null', async () => {
  const { records } = sync_at(404)
  assert.equal(await records.get('x.html'), null)
})

it('a refused read or write names the key and status', async () => {
  const { records } = sync_at(403)
  await assert.rejects(records.get('x.html'), /sync x.html: 403/)
  await assert.rejects(records.put('x.html', 'b'), /sync x.html: 403/)
})

it('writes a record with its body', async () => {
  const { records, calls } = sync_at(200)
  await records.put('x.html', 'body')
  assert.equal(calls[0].method, 'PUT')
  assert.equal(calls[0].body, 'body')
})
