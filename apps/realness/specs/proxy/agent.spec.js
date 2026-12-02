import assert from 'node:assert/strict'
import { it } from 'node:test'
import { call_upstream } from '../../src/proxy/agent.js'

it('the proxy chooses the model and keeps the other request fields', async () => {
  let sent
  await call_upstream(
    {
      model: 'client-choice',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }]
    },
    {
      key: 'test-key',
      fetcher: async (url, options) => {
        sent = { url, options }
        return new Response(null, { status: 200 })
      }
    }
  )
  assert.equal(sent.url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(sent.options.headers.authorization, 'Bearer test-key')
  assert.equal(sent.options.headers['HTTP-Referer'], 'https://pi.dev')
  assert.equal(sent.options.headers['X-OpenRouter-Title'], 'pi')
  assert.deepEqual(JSON.parse(sent.options.body), {
    model: 'deepseek/deepseek-v4.1-flash-1017',
    stream: true,
    messages: [{ role: 'user', content: 'hi' }],
    provider: {
      max_price: { prompt: 0.3, completion: 1.2 },
      sort: 'price',
      quantizations: ['fp8', 'unknown']
    },
    reasoning: { effort: 'low' },
    usage: { include: true }
  })
})

it("the house model keeps a caller's own reasoning setting", async () => {
  let sent
  await call_upstream(
    { reasoning: { effort: 'high' }, messages: [] },
    {
      fetcher: async (_url, options) => {
        sent = JSON.parse(options.body)
        return new Response(null, { status: 200 })
      }
    }
  )
  assert.deepEqual(sent.reasoning, { effort: 'high' })
})
