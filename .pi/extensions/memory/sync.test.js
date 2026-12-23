import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ask_sync } from './sync.js'

test('k5: remember asks sync with the sign-in pass', async () => {
  const calls = []
  const fetch_fn = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({ text: 'Last session: s1', details: { next: 'k6' } }))
  }
  const answer = await ask_sync(
    { action: 'where', path: 'graph-memory' },
    { origin: 'https://sync.test', pass: async () => 'tok', fetch_fn }
  )
  assert.equal(calls[0].url, 'https://sync.test/v1/remember')
  assert.equal(calls[0].init.headers.authorization, 'Bearer tok')
  assert.deepEqual(JSON.parse(calls[0].init.body), { action: 'where', path: 'graph-memory' })
  assert.deepEqual(answer, { text: 'Last session: s1', details: { next: 'k6' } })
})

test('k5: a sync failure surfaces', async () => {
  const fetch_fn = async () => new Response('no', { status: 503 })
  await assert.rejects(
    ask_sync({ action: 'stats' }, { origin: 'https://sync.test', pass: async () => 'tok', fetch_fn }),
    /sync remember failed: 503/
  )
})
