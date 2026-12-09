import assert from 'node:assert/strict'
import { after, it } from 'node:test'
import { createHmac, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { disk } from '#root/src/can/disk.js'
import {
  WARN_AT,
  apply_event,
  checkout,
  form,
  grant_pack,
  limit_status,
  plan_source,
  verify_stripe
} from '../../src/proxy/billing.js'
import { balance_store } from '#root/src/proxy/balance.js'
import { out_path } from '#root/lib/output.js'

const base = out_path(`billing-test-${randomUUID()}/`)
after(() => rm(base, { recursive: true, force: true }))
const A = '+14155550123'
const plan = {
  status: 'active',
  credit: 5,
  start: '2026-10-01',
  end: '9999-12-31T00:00:00.000Z'
}

it('b1d: Stripe form encoding nests keys', () => {
  assert.equal(
    decodeURIComponent(
      form({
        mode: 'subscription',
        line_items: { 0: { price: 'p', quantity: 1 } },
        skip: null
      }).toString()
    ),
    'mode=subscription&line_items[0][price]=p&line_items[0][quantity]=1'
  )
})

it('b3: checkout sells one pack, paid once, named to the phone', async () => {
  let sent
  const stripe = {
    post: async (path, params) => (
      (sent = { path, params }),
      { url: 'https://checkout.stripe.com/c/x' }
    )
  }
  assert.deepEqual(
    await checkout(stripe, {
      phone: A,
      amount: 20,
      account_url: 'https://pay.test/account'
    }),
    { url: 'https://checkout.stripe.com/c/x' }
  )
  assert.equal(sent.path, '/checkout/sessions')
  assert.equal(sent.params.mode, 'payment')
  assert.equal(sent.params.line_items[0].price_data.unit_amount, 2000)
  assert.equal(sent.params.metadata.phone, A)
  assert.deepEqual(sent.params.payment_method_types, ['card'])
  assert.equal(sent.params.billing_address_collection, 'auto')
  assert.deepEqual(sent.params.phone_number_collection, { enabled: false })
  assert.equal(sent.params.shipping_address_collection, undefined)
  assert.equal(sent.params.custom_fields, undefined)
  assert.equal(sent.params.success_url, 'https://pay.test/account?paid=1')
  assert.equal(sent.params.cancel_url, 'https://pay.test/account')
  await assert.rejects(checkout(stripe, { phone: 'nope', amount: 5 }), /phone/)
  await assert.rejects(checkout(stripe, { phone: A, amount: 7 }), /pack/)
})

it('b3: a paid checkout adds its pack once; a replay adds nothing', async () => {
  const balances = balance_store(disk(`${base}${randomUUID()}`), { ttl_ms: 0 })
  const event = {
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_1',
        mode: 'payment',
        payment_status: 'paid',
        payment_intent: 'pi_1',
        amount_total: 2000,
        created: 1_795_000_000,
        metadata: { phone: A }
      }
    }
  }
  const added = await apply_event(event, { balances })
  assert.deepEqual([added.id, added.amount], ['pi_1', 20])
  await apply_event(event, { balances })
  assert.deepEqual(
    (await balances.get(A)).packs.map(pack => [pack.id, pack.amount]),
    [['pi_1', 20]]
  )
  const unpaid = structuredClone(event)
  unpaid.data.object.payment_status = 'unpaid'
  assert.equal(await apply_event(unpaid, { balances }), null)
})

const sign = (raw, secret, time = Math.floor(Date.now() / 1000)) =>
  `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${raw}`).digest('hex')}`

it('b1d: webhook signatures: good, forged, stale', () => {
  const raw = JSON.stringify({ type: 'invoice.paid' })
  assert.equal(
    verify_stripe(raw, sign(raw, 'whsec_x'), 'whsec_x').type,
    'invoice.paid'
  )
  assert.throws(
    () => verify_stripe(raw, sign(raw, 'whsec_other'), 'whsec_x'),
    /bad signature/
  )
  assert.throws(
    () =>
      verify_stripe(
        raw,
        sign(raw, 'whsec_x', Math.floor(Date.now() / 1000) - 600),
        'whsec_x'
      ),
    /stale/
  )
  assert.throws(
    () => verify_stripe(raw, undefined, 'whsec_x'),
    /stale or missing/
  )
})

it(`b1c: warnings at ${WARN_AT.join('% and ')}%, each with a way to pay`, () => {
  const free = { day: { cost: 1000 }, month: { cost: 10_000 } }
  const spent = (day, month, cost = 0) => ({
    day: { tokens: 0, cost: day, paid: 0 },
    month: { tokens: 0, cost: month, paid: 0 },
    period: { tokens: 0, cost, paid: cost }
  })
  assert.equal(limit_status({ free, paid: null }, spent(749, 749)).warn, null)
  assert.deepEqual(
    limit_status({ free, paid: null }, spent(750, 750)).warn.at,
    75
  )
  assert.deepEqual(
    limit_status({ free, paid: null }, spent(899, 899)).warn.at,
    75
  )
  const day = limit_status({ free, paid: null }, spent(900, 900), {
    pay_url: 'https://pay.test'
  })
  assert.deepEqual(
    [day.warn.limit, day.warn.percent, day.warn.at],
    ['day', 90, 90]
  )
  assert.match(day.warn.message, /https:\/\/pay\.test/)
  assert.equal(
    limit_status({ free, paid: null }, spent(950, 9500)).warn.limit,
    'month'
  )
  const credit = limit_status({ free, paid: plan }, spent(0, 0, 3.9))
  assert.deepEqual(
    [credit.plan, credit.warn.limit, credit.paid.left.toFixed(2)],
    ['paid', 'credit', '0.32']
  )
  assert.match(credit.warn.message, /model credit\. Buy credit at /)
  assert.equal(limit_status({ free, paid: plan }, spent(0, 0, 1)).warn, null)
  const cut = limit_status({ free, paid: null }, spent(1000, 1000))
  assert.deepEqual([cut.warn.limit, cut.warn.at], ['day', 100])
  assert.match(
    cut.warn.message,
    /^Today's free model use is spent\. Model calls stop until midnight UTC\./
  )
})

it('b2: an admin grant adds a pack; the balance pays at cost plus margin', async () => {
  const balances = balance_store(disk(`${base}${randomUUID()}`), { ttl_ms: 0 })
  const now = new Date('2026-10-16T21:00:00Z')
  const granted = await grant_pack(balances, A, { credit: 20, now })
  assert.equal(granted.amount, 20)
  let paid = 0
  const ledger = { spent_since: async () => ({ paid }) }
  const plans = plan_source({}, { balances, ledger })
  assert.deepEqual((await plans(A, now)).paid, {
    status: 'active',
    credit: 20,
    start: '2026-10-16',
    end: '9999-12-31T00:00:00.000Z'
  })
  paid = 10
  const later = new Date('2026-10-30T00:00:00Z')
  const settled = (await plans(A, later)).paid
  assert.deepEqual([settled.credit, settled.start], [8, '2026-10-24'])
  assert.equal((await balances.get(A)).settled.through, '2026-10-23')
  assert.equal(
    (await plan_source({}, { balances, ledger })('+14155550999', now)).paid,
    null
  )
})

it('an admin grant refuses a bad phone or credit', async () => {
  const balances = balance_store(disk(`${base}${randomUUID()}`), { ttl_ms: 0 })
  await assert.rejects(grant_pack(balances, '555', { credit: 1 }), /phone/)
  await assert.rejects(grant_pack(balances, A, { credit: 0 }), /credit/)
})
