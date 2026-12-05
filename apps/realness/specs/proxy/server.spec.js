import assert from 'node:assert/strict'
import { after, before, it } from 'node:test'
import { existsSync } from 'node:fs'
import { QUOTA_MESSAGES, agent_service } from '../../src/proxy/server.js'
import { issue_model_pass } from '../../src/proxy/model-pass.js'

const secret = 'model-pass-server-test-secret-at-least-thirty-two-bytes'
let server, url, calls, rows, spans
const settle = () => new Promise(resolve => setTimeout(resolve, 10))
before(async () => {
  calls = []
  rows = []
  spans = []
  server = agent_service({
    identify_phone: async token =>
      token === 'phone.token.signature' ? { phone: '+14155550123' } : null,
    secret,
    key: 'test-key',
    ledger: { record: async (phone, row) => rows.push({ phone, ...row }) },
    telemetry: span => spans.push(span),
    fetcher: async (_url, options) => {
      calls.push(options)
      return new Response('data: done\n', {
        headers: { 'content-type': 'text/event-stream' }
      })
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
after(() => new Promise(resolve => server.close(resolve)))

it('a stranger cannot spend upstream calls', async () => {
  const result = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer shared-pass' },
    body: '{}'
  })
  assert.equal(result.status, 401)
  assert.equal(calls.length, 0)
})

it('an identified person receives the streamed reply', async () => {
  const result = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer phone.token.signature',
      'user-agent': 'pi/1.0 (darwin)'
    },
    body: JSON.stringify({ messages: [] })
  })
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('content-type'), 'text/event-stream')
  assert.equal(await result.text(), 'data: done\n')
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(calls[0].body).usage, { include: true })
  await settle()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].phone, '+14155550123')
  assert.equal(rows[0].actor, 'phone')
  assert.equal(rows[0].payer, '+14155550123')
  assert.equal(rows[0].reply_bytes, 11)
  assert.equal(rows[0].request_bytes, 15)
  assert.equal(rows[0].client, 'pi/1.0 (darwin)')
  assert.ok(rows[0].latency_ms >= 0)
  assert.equal(spans.length, 1)
  assert.doesNotMatch(JSON.stringify(spans[0]), /14155550123/)
  assert.equal(spans[0].name, 'model.call')
  assert.equal(spans[0].status.code, 1)
})

it('the operator usage report needs the operator secret', async () => {
  const secret = 'operator-secret-for-proxy-tests-at-least-32'
  const reports = []
  const ledger = {
    report: async day => (reports.push(day), { day, people: 1, totals: {} }),
    report_days: async days => days.map(day => ({ day, people: 1, totals: {} }))
  }
  const handler = proxy_handler({
    agent: () => {},
    usage: usage_handler({ secret, ledger, warn: () => {} })
  })
  const operator = createServer(handler)
  await new Promise(done => operator.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${operator.address().port}`
  try {
    assert.equal((await fetch(`${at}/usage`)).status, 401)
    assert.equal(
      (
        await fetch(`${at}/usage`, {
          headers: { authorization: 'Bearer nope' }
        })
      ).status,
      401
    )
    const auth = { authorization: `Bearer ${secret}` }
    const today = await fetch(`${at}/usage?day=2026-10-01`, { headers: auth })
    assert.equal(today.status, 200)
    assert.equal((await today.json()).day, '2026-10-01')
    assert.equal(
      (await fetch(`${at}/usage?day=10-01-2026`, { headers: auth })).status,
      400
    )
    assert.equal(
      (await fetch(`${at}/usage?days=0`, { headers: auth })).status,
      400
    )
    const series = await (
      await fetch(`${at}/usage?day=2026-10-03&days=3`, { headers: auth })
    ).json()
    assert.deepEqual(
      series.days.map(day => day.day),
      ['2026-10-01', '2026-10-02', '2026-10-03']
    )
    assert.equal(series.from, '2026-10-01')
    assert.equal(series.to, '2026-10-03')
  } finally {
    await new Promise(done => operator.close(done))
  }
})

it('without an operator secret the usage route is not there', async () => {
  const handler = proxy_handler({ agent: () => {} })
  const server = createServer(handler)
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  try {
    const reply = await fetch(`http://127.0.0.1:${server.address().port}/usage`)
    assert.equal(reply.status, 404)
  } finally {
    await new Promise(done => server.close(done))
  }
})

it('actor pass works; forged passes do not', async () => {
  const actor = { phone: '+14155550123', id: 'a-abcdef123456' }
  const pass = issue_model_pass(actor, secret)
  const result = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${pass}` },
    body: '{}'
  })
  assert.equal(result.status, 200)
  assert.equal(calls.length, 2)
  const [body, signature] = pass.split('.')
  const rejected = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${body}.${signature[0] === 'a' ? 'b' : 'a'}${signature.slice(1)}`
    },
    body: '{}'
  })
  assert.equal(rejected.status, 401)
  assert.equal(calls.length, 2)
  await settle()
  assert.equal(rows.length, 2)
  assert.equal(rows[1].actor, 'a-abcdef123456')
  assert.equal(rows[1].payer, '+14155550123')
})

it("b1a: an app's pass bills the app's owner", async () => {
  const pass = issue_model_pass(
    { phone: '+14155550199', id: 'app-abcdef123456' },
    secret
  )
  const result = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${pass}` },
    body: '{}'
  })
  assert.equal(result.status, 200)
  await settle()
  const row = rows.at(-1)
  assert.deepEqual(
    [row.phone, row.payer, row.actor],
    ['+14155550199', '+14155550199', 'app-abcdef123456']
  )
})

it('quota: over is 429, unreadable is 503, neither calls upstream', async () => {
  const start = async spent => {
    const quota_server = agent_service({
      identify_phone: async () => ({ phone: '+14155550123' }),
      secret,
      key: 'test-key',
      plan_for: async () => ({
        free: { day: { tokens: 100 }, month: { tokens: 1000 } },
        paid: null
      }),
      warn: () => {},
      ledger: { spent, record: async () => {} },
      fetcher: async (_url, options) => (
        calls.push(options),
        new Response('ok')
      )
    })
    await new Promise(resolve => quota_server.listen(0, '127.0.0.1', resolve))
    const reply = await fetch(
      `http://127.0.0.1:${quota_server.address().port}`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer phone.token.signature' },
        body: '{}'
      }
    )
    await new Promise(resolve => quota_server.close(resolve))
    return reply.status === 429
      ? (await reply.json()).error.limit
      : reply.status
  }
  const at = (day, month) => async () => ({
    day: { tokens: day, cost: 0 },
    month: { tokens: month, cost: 0 }
  })
  const before = calls.length
  assert.equal(await start(at(100, 100)), 'day')
  assert.equal(await start(at(0, 1000)), 'month')
  assert.equal(
    await start(async () => {
      throw new Error('down')
    }),
    503
  )
  assert.equal(calls.length, before)
  assert.equal(await start(at(99, 999)), 200)
})

const pi_retry = new URL(
  '../../../../.pi/agent/npm/node_modules/@earendil-works/pi-ai/dist/utils/retry.js',
  import.meta.url
)
it(
  'Pi does not retry the quota refusal',
  { skip: !existsSync(pi_retry) && 'no local pi-ai' },
  async () => {
    const { isRetryableAssistantError } = await import(pi_retry)
    for (const message of Object.values(QUOTA_MESSAGES))
      assert.equal(
        isRetryableAssistantError({
          stopReason: 'error',
          errorMessage: `429 ${message}`
        }),
        false
      )
    assert.equal(
      isRetryableAssistantError({
        stopReason: 'error',
        errorMessage: '429 Too many requests'
      }),
      true
    )
  }
)

import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import {
  agent_handler,
  checkout_handler,
  limit_handler,
  proxy_handler,
  usage_handler,
  wants_house,
  webhook_handler
} from '../../src/proxy/server.js'
import { HOUSE_MODEL, MODEL } from '../../src/proxy/agent.js'

const paid_plan = {
  status: 'active',
  credit: 5,
  start: '2026-10-01',
  end: '9999-12-31T00:00:00.000Z'
}
async function routed({
  paid = null,
  cost = 0,
  stripe = null,
  used = 10,
  today = []
}) {
  const sent = [],
    recorded = [],
    put = []
  const identify_phone = async () => ({ phone: '+14155550123' })
  const ledger = {
    spent: async () => ({
      day: { tokens: 0, cost: used, paid: 0 },
      month: { tokens: 0, cost: used, paid: 0 }
    }),
    spent_since: async () => ({ tokens: 0, cost, paid: cost }),
    day: async () => ({ rows: today }),
    record: async (phone, row) => recorded.push(row)
  }
  const plan_for = async () => ({
    free: { day: { cost: 100 }, month: { cost: 1000 } },
    paid
  })
  const balances = {
    update: async (phone, change) => {
      const next = change({ packs: [], settled: { amount: 0, through: '' } })
      put.push({ phone, ...next })
      return next
    }
  }
  const handler = proxy_handler({
    agent: agent_handler({
      identify_phone,
      secret,
      key: 'k',
      ledger,
      plan_for,
      warn: () => {},
      fetcher: async (_u, o) => (
        sent.push(JSON.parse(o.body)),
        new Response('{}')
      )
    }),
    limit: limit_handler({ identify_phone, secret, ledger, plan_for }),
    pay: checkout_handler({ identify_phone, secret, stripe }),
    webhook: webhook_handler({
      stripe,
      balances,
      webhook_secret: 'whsec_t',
      log: () => {},
      warn: () => {}
    }),
    origins: ['https://realness-development.web.app']
  })
  const server = createServer(handler)
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${server.address().port}`
  const auth = { authorization: 'Bearer phone.token.signature' }
  return {
    at,
    auth,
    sent,
    recorded,
    put,
    close: () => new Promise(done => server.close(done))
  }
}

it('health answers without a token, for readiness', async () => {
  const app = await routed({})
  try {
    const result = await fetch(`${app.at}/health`)
    assert.equal(result.status, 200)
    assert.equal((await result.text()).trim(), 'ok')
  } finally {
    await app.close()
  }
})

it('b1d: the house model is asked for by name', () => {
  assert.equal(wants_house({ model: 'house' }), true)
  assert.equal(wants_house({ model: 'realness/deepseek' }), true)
  assert.equal(wants_house({ model: 'standard' }), false)
  assert.equal(wants_house({}), false)
})

it('b1d: free people get the free model; the house model needs a plan', async () => {
  const s = await routed({})
  const free = await fetch(`${s.at}/chat/completions`, {
    method: 'POST',
    headers: s.auth,
    body: JSON.stringify({ model: 'standard' })
  })
  assert.equal(free.status, 200)
  const house = await fetch(`${s.at}/chat/completions`, {
    method: 'POST',
    headers: s.auth,
    body: JSON.stringify({ model: 'house' })
  })
  assert.equal(house.status, 429)
  assert.equal((await house.json()).error.limit, 'plan')
  await settle()
  assert.deepEqual(
    [s.sent.length, s.sent[0].model, s.recorded[0].plan],
    [1, MODEL, 'free']
  )
  await s.close()
})

it('b2: paid people reach the house model until cost plus margin spends the credit', async () => {
  const s = await routed({ paid: paid_plan, cost: 4.16 })
  const ok = await fetch(`${s.at}/v1/chat/completions`, {
    method: 'POST',
    headers: s.auth,
    body: JSON.stringify({ model: 'house' })
  })
  assert.equal(ok.status, 200)
  await settle()
  assert.deepEqual([s.sent[0].model, s.recorded[0].plan], [HOUSE_MODEL, 'paid'])
  await s.close()
  const spent = await routed({ paid: paid_plan, cost: 4.17 })
  const refused = await fetch(`${spent.at}/chat/completions`, {
    method: 'POST',
    headers: spent.auth,
    body: JSON.stringify({ model: 'house' })
  })
  assert.equal((await refused.json()).error.limit, 'credit')
  await spent.close()
})

it('chat goes on paid credit once the free tokens are spent', async () => {
  const ask = app =>
    fetch(`${app.at}/chat/completions`, {
      method: 'POST',
      headers: app.auth,
      body: JSON.stringify({ model: 'standard' })
    })
  const free_spent = await routed({ used: 100 })
  const blocked = await ask(free_spent)
  assert.equal((await blocked.json()).error.limit, 'day')
  await free_spent.close()
  const paying = await routed({ used: 100, paid: paid_plan, cost: 1 })
  assert.equal((await ask(paying)).status, 200)
  await settle()
  assert.equal(paying.recorded[0].plan, 'paid')
  await paying.close()
  const still_free = await routed({ paid: paid_plan })
  assert.equal((await ask(still_free)).status, 200)
  await settle()
  assert.equal(still_free.recorded[0].plan, 'free')
  await still_free.close()
  const credit_gone = await routed({ used: 100, paid: paid_plan, cost: 5 })
  assert.equal((await (await ask(credit_gone)).json()).error.limit, 'credit')
  await credit_gone.close()
})

it('browser model preflight allows the OpenAI SDK headers', async () => {
  const s = await routed({})
  try {
    const headers = [
      'authorization',
      'content-type',
      'x-stainless-lang',
      'x-stainless-package-version',
      'x-stainless-os',
      'x-stainless-arch',
      'x-stainless-runtime',
      'x-stainless-runtime-version',
      'x-stainless-retry-count',
      'x-stainless-timeout'
    ]
    const response = await fetch(`${s.at}/chat/completions`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://realness-development.web.app',
        'access-control-request-method': 'POST',
        'access-control-request-headers': headers.join(', ')
      }
    })
    assert.equal(response.status, 204)
    const allowed = response.headers
      .get('access-control-allow-headers')
      .toLowerCase()
      .split(',')
      .map(value => value.trim())
    for (const header of headers)
      assert.ok(allowed.includes(header), `missing ${header}`)
  } finally {
    await s.close()
  }
})

it('b1c: GET /limit answers the caller, with CORS for the pay page', async () => {
  const s = await routed({ paid: paid_plan, cost: 4.5 })
  const reply = await fetch(`${s.at}/limit`, {
    headers: { ...s.auth, origin: 'https://realness-development.web.app' }
  })
  assert.equal(
    reply.headers.get('access-control-allow-origin'),
    'https://realness-development.web.app'
  )
  const status = await reply.json()
  assert.deepEqual(
    [status.plan, status.warn.limit, status.free.day.used],
    ['paid', 'credit', 10]
  )
  assert.equal((await fetch(`${s.at}/limit`)).status, 401)
  assert.equal(
    (await (await fetch(`${s.at}/pay/limit`, { headers: s.auth })).json()).plan,
    'paid'
  )
  const stranger = await fetch(`${s.at}/limit`, {
    headers: { ...s.auth, origin: 'https://evil.test' }
  })
  assert.equal(stranger.headers.get('access-control-allow-origin'), null)
  const preflight = await fetch(`${s.at}/pay/checkout`, {
    method: 'OPTIONS',
    headers: { origin: 'https://realness-development.web.app' }
  })
  assert.equal(preflight.status, 204)
  await s.close()
})

it('b1d: checkout is off without Stripe, on with it', async () => {
  const off = await routed({})
  assert.equal(
    (
      await fetch(`${off.at}/pay/checkout`, {
        method: 'POST',
        headers: off.auth
      })
    ).status,
    503
  )
  await off.close()
  const stripe = {
    post: async () => ({ url: 'https://checkout.stripe.com/c/x' }),
    get: async () => ({})
  }
  const on = await routed({ stripe })
  assert.equal(
    (
      await (
        await fetch(`${on.at}/pay/checkout`, {
          method: 'POST',
          headers: on.auth,
          body: JSON.stringify({ amount: 20 })
        })
      ).json()
    ).url,
    'https://checkout.stripe.com/c/x'
  )
  assert.equal(
    (
      await fetch(`${on.at}/pay/checkout`, {
        method: 'POST',
        headers: on.auth,
        body: JSON.stringify({ amount: 7 })
      })
    ).status,
    400
  )
  assert.equal(
    (await fetch(`${on.at}/pay/checkout`, { method: 'POST' })).status,
    401
  )
  await on.close()
})

it('b3: a signed webhook adds the pack; an unsigned one does nothing', async () => {
  const s = await routed({ stripe: {} })
  const raw = JSON.stringify({
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_1',
        mode: 'payment',
        payment_status: 'paid',
        payment_intent: 'pi_1',
        amount_total: 2000,
        created: 1_795_000_000,
        metadata: { phone: '+14155550123' }
      }
    }
  })
  const time = Math.floor(Date.now() / 1000)
  const signature = `t=${time},v1=${createHmac('sha256', 'whsec_t').update(`${time}.${raw}`).digest('hex')}`
  assert.equal(
    (await fetch(`${s.at}/pay/webhook`, { method: 'POST', body: raw })).status,
    400
  )
  assert.equal(s.put.length, 0)
  assert.equal(
    (
      await fetch(`${s.at}/pay/webhook`, {
        method: 'POST',
        headers: { 'stripe-signature': signature },
        body: raw
      })
    ).status,
    200
  )
  assert.deepEqual(
    [s.put[0].phone, s.put[0].packs[0].id, s.put[0].packs[0].amount],
    ['+14155550123', 'pi_1', 20]
  )
  await s.close()
})

it('c10: past the free part, actor time needs credit left', async () => {
  const past = [{ model: 'actor-time', cost: 1 }]
  const answer = async options => {
    const s = await routed(options)
    const status = await (
      await fetch(`${s.at}/limit`, { headers: s.auth })
    ).json()
    await s.close()
    return status.actor_time
  }
  assert.equal(await answer({}), true)
  assert.equal(await answer({ today: past }), false)
  assert.equal(await answer({ today: past, paid: paid_plan, cost: 1 }), true)
  assert.equal(
    await answer({ today: past, paid: paid_plan, cost: 1000 }),
    false
  )
})
