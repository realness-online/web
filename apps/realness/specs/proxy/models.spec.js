import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createServer } from 'node:http'
import { models_handler } from '../../src/proxy/models.js'

const secret = 'model-pass-models-test-secret-at-least-thirty-two-bytes'
const owner = '+14155550123'
const identify_phone = async token =>
  ({
    'owner.token.signature': { phone: owner },
    'other.token.signature': { phone: '+14155550999' }
  })[token] ?? null

const serve = async handler => {
  const server = createServer(handler)
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close()
  }
}

const handler_with = ({ wake }) => {
  const sent = []
  const handler = models_handler({
    identify_phone,
    secret,
    allowed: [owner],
    base: 'http://gpu:8080',
    wake,
    fetcher: async (url, options) => {
      sent.push({ url, body: options.body?.toString() })
      return Response.json({ masks: 1 })
    },
    warn: () => {}
  })
  return { handler, sent }
}

const owner_call = url =>
  fetch(`${url}/models/sam`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer owner.token.signature',
      'content-type': 'image/png'
    },
    body: 'picture'
  })

it('a stranger or someone not allowed never wakes the machine', async () => {
  const woken = []
  const { handler } = handler_with({ wake: async () => woken.push(1) })
  const { url, close } = await serve(handler)
  try {
    const stranger = await fetch(`${url}/models/sam`, {
      method: 'POST',
      body: 'x'
    })
    const other = await fetch(`${url}/models/sam`, {
      method: 'POST',
      headers: { authorization: 'Bearer other.token.signature' },
      body: 'x'
    })
    assert.deepEqual([stranger.status, other.status], [401, 403])
    assert.equal(woken.length, 0)
  } finally {
    close()
  }
})

it('the owner wakes the machine and reaches the model route', async () => {
  const woken = []
  const { handler, sent } = handler_with({ wake: async () => woken.push(1) })
  const { url, close } = await serve(handler)
  try {
    const result = await owner_call(url)
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), { masks: 1 })
    assert.deepEqual(sent, [{ url: 'http://gpu:8080/sam', body: 'picture' }])
    assert.equal(woken.length, 1)
  } finally {
    close()
  }
})

it('the query string reaches the machine', async () => {
  const { handler, sent } = handler_with({ wake: async () => {} })
  const { url, close } = await serve(handler)
  try {
    await fetch(`${url}/models/run/sam.onnx?keep`, {
      method: 'POST',
      headers: { authorization: 'Bearer owner.token.signature' },
      body: 'x'
    })
    assert.equal(sent[0].url, 'http://gpu:8080/run/sam.onnx?keep')
  } finally {
    close()
  }
})

it('a machine that will not wake answers a timeout, and nothing is sent', async () => {
  const { handler, sent } = handler_with({
    wake: async () => {
      throw new Error('did not wake')
    }
  })
  const { url, close } = await serve(handler)
  try {
    assert.equal((await owner_call(url)).status, 504)
    assert.equal(sent.length, 0)
  } finally {
    close()
  }
})
