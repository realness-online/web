import {
  createHmac as create_hmac,
  timingSafeEqual as timing_safe_equal
} from 'node:crypto'
import { free_cost, free_limits } from './usage.js'
import { add_pack, charge, paid_from, settle_due } from './balance.js'
import { person_settings } from '#root/src/settings/environments.js'
import { MS_PER_SECOND, PERCENT } from '#root/lib/units.js'
import { PACKS } from '#root/lib/packs.js'

export { PACKS }

const FIRST_WARNING = 75
const CENTS = 100

const PHONE = /^\+[1-9]\d{6,14}$/
const STRIPE = 'https://api.stripe.com/v1'
const TOLERANCE_S = 300
/** The ramp: a warning at each step, once per limit per day; 100 is the cutoff. */
export const WARN_AT = [FIRST_WARNING, 90, PERCENT]
export const PAY_URL = `${person_settings.public_url}/pay`
export const ACCOUNT_URL = `${person_settings.public_url}/account`

/**
 * What limits a person has now: free always, and paid from their balance.
 * @param {Record<string, string | undefined>} env
 * @param {{ balances: any, ledger: any }} prepaid
 */
export const plan_source = (env, { balances, ledger }) => {
  const free = free_limits(env)
  return async (phone, now = new Date()) => ({
    free,
    paid: paid_from(await settle_due(balances, ledger, phone, now))
  })
}

/**
 * An admin grant: a pack of credit, added to the balance today.
 * @param {{ get: (phone: string) => Promise<any>, update: (phone: string, change: Function) => Promise<any> }} balances
 * @param {string} phone
 * @param {{ credit: number, now?: Date }} options
 */
export const grant_pack = async (
  balances,
  phone,
  { credit, now = new Date() }
) => {
  if (!PHONE.test(phone ?? '')) throw new Error('grant needs a phone')
  if (!(credit > 0)) throw new Error('--credit must be more than 0 dollars')
  const at = now.toISOString()
  const pack = { id: `grant-${at}`, amount: credit, at }
  await balances.update(phone, stored => add_pack(stored, pack))
  return { phone, ...pack }
}

/** Stripe's form encoding, with nested keys as a[b][c]. */
export const form = (params, prefix = '', out = new URLSearchParams()) => {
  for (const [key, value] of Object.entries(params)) {
    const name = prefix ? `${prefix}[${key}]` : key
    if (value === null || value === undefined) continue
    if (typeof value === 'object') form(value, name, out)
    else out.append(name, String(value))
  }
  return out
}

export const stripe_api = (key, fetcher = fetch) => {
  if (!key) throw new Error('stripe key required')
  const call = async (method, path, params) => {
    const response = await fetcher(`${STRIPE}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(params
          ? { 'content-type': 'application/x-www-form-urlencoded' }
          : {})
      },
      body: params ? form(params).toString() : undefined
    })
    const body = await response.json()
    if (!response.ok)
      throw new Error(
        `stripe ${method} ${path}: ${body?.error?.message ?? response.status}`
      )
    return body
  }
  return {
    post: (path, params) => call('POST', path, params),
    get: path => call('GET', path)
  }
}

export const WEBHOOK_EVENTS = ['checkout.session.completed']

/**
 * A Checkout Session for one credit pack, paid once; returns Stripe's hosted
 * URL. It asks for an email and a card, and nothing else: Stripe collects a
 * billing address only where the card network demands one.
 */
export const checkout = async (
  stripe,
  { phone, amount, account_url = ACCOUNT_URL }
) => {
  if (!PHONE.test(phone ?? '')) throw new Error('checkout needs a phone')
  if (!PACKS.includes(amount))
    throw new Error(`a pack is ${PACKS.map(one => `$${one}`).join(', ')}`)
  const session = await stripe.post('/checkout/sessions', {
    mode: 'payment',
    line_items: {
      0: {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: amount * CENTS,
          product_data: { name: `Realness credit, $${amount}` }
        }
      }
    },
    payment_method_types: ['card'],
    billing_address_collection: 'auto',
    phone_number_collection: { enabled: false },
    client_reference_id: phone,
    metadata: { phone, amount },
    success_url: `${account_url}?paid=1`,
    cancel_url: account_url
  })
  return { url: session.url }
}

/** Checks the `Stripe-Signature` header against the raw body. */
export const verify_stripe = (raw, header, secret, now = Date.now()) => {
  if (!secret) throw new Error('webhook secret required')
  const parts = Object.groupBy(
    String(header ?? '')
      .split(',')
      .map(part => part.split('=')),
    ([name]) => name
  )
  const time = Number(parts.t?.[0]?.[1])
  if (
    !Number.isSafeInteger(time) ||
    Math.abs(now / MS_PER_SECOND - time) > TOLERANCE_S
  )
    throw new Error('stale or missing signature')
  const expected = create_hmac('sha256', secret)
    .update(`${time}.${raw}`)
    .digest()
  const ok = (parts.v1 ?? []).some(([, value]) => {
    const actual = Buffer.from(value ?? '', 'hex')
    return (
      actual.length === expected.length && timing_safe_equal(actual, expected)
    )
  })
  if (!ok) throw new Error('bad signature')
  return JSON.parse(raw)
}

const iso_of = seconds => new Date(seconds * MS_PER_SECOND).toISOString()

/**
 * Applies one verified Stripe event: a paid checkout adds its pack. Returns
 * what changed, or null for events it ignores.
 */
export const apply_event = async (event, { balances }) => {
  const object = event?.data?.object ?? {}
  if (event?.type === 'checkout.session.completed') {
    if (object.mode !== 'payment' || object.payment_status !== 'paid')
      return null
    const phone = object.metadata?.phone
    if (!PHONE.test(phone ?? '')) throw new Error('checkout has no phone')
    const pack = {
      id: object.payment_intent ?? object.id,
      amount: object.amount_total / CENTS,
      at: iso_of(object.created)
    }
    await balances.update(phone, stored => add_pack(stored, pack))
    return { phone, status: 'pack', ...pack }
  }
  return null
}

const finite = n => (Number.isFinite(n) ? n : null)
const percent = (used, cap) =>
  Number.isFinite(cap) && cap > 0
    ? Math.min(PERCENT, Math.floor((used / cap) * PERCENT))
    : null

/**
 * Limits, use, and the one warning worth showing, from `{ free, paid }` and
 * what is spent. Each warning offers a way to pay.
 */
export const limit_status = (
  { free, paid },
  { day, month, period },
  { pay_url = PAY_URL } = {}
) => {
  const part = (used, cap) => ({
    used: free_cost(used),
    limit: finite(cap.cost),
    left: finite(Math.max(0, cap.cost - free_cost(used))),
    percent: percent(free_cost(used), cap.cost)
  })
  /**
   * @typedef {{ used: number, limit: number | null, left: number | null, percent: number | null }} SpendPart
   *
   * @type {{ plan: string, free: { day: SpendPart, month: SpendPart }, paid: { credit: number, used: number, left: number, percent: number | null } | null, pay_url: string, warn: { limit: string, percent: number, at: number | undefined, message: string } | null }}
   */
  const status = {
    plan: paid ? 'paid' : 'free',
    free: { day: part(day, free.day), month: part(month, free.month) },
    paid: paid
      ? {
          credit: paid.credit,
          used: charge(period.paid),
          left: Math.max(0, paid.credit - charge(period.paid)),
          percent: percent(charge(period.paid), paid.credit)
        }
      : null,
    pay_url,
    warn: null
  }
  /**
   * One warning candidate per limit: what to call it, how full it is, how to
   * describe it, when it resets, and how to pay. A null entry is skipped.
   * @type {([string, number | null, string, string, string] | null)[]}
   */
  const parts = [
    status.paid
      ? [
          'credit',
          status.paid.percent,
          'your model credit',
          'you buy more',
          `Buy credit at ${pay_url}`
        ]
      : null,
    [
      'month',
      status.free.month.percent,
      "this month's free model use",
      'the 1st, UTC',
      `Buy credit at ${pay_url}`
    ],
    [
      'day',
      status.free.day.percent,
      "today's free model use",
      'midnight UTC',
      `Buy credit at ${pay_url}`
    ]
  ]
  /** @type {{ limit: string, percent: number, at: number | undefined, message: string }[]} */
  const candidates = []
  for (const part of parts) {
    if (!part) continue
    const [limit, percent, what, back, pay] = part
    if (typeof percent !== 'number' || percent < WARN_AT[0]) continue
    const at = WARN_AT.filter(step => percent >= step).at(-1)
    const cap = what[0].toUpperCase() + what.slice(1)
    const message =
      at === PERCENT
        ? `${cap} is spent. Model calls stop until ${back}. ${pay}`
        : `You've used ${percent}% of ${what}. ${pay}`
    candidates.push({ limit, percent, at, message })
  }
  status.warn = candidates[0] ?? null
  return status
}
