import { item_html, read_item, read_items } from '#root/lib/items.js'
import { ISO_DATE, MS_PER_DAY } from '#root/lib/units.js'

/* eslint-disable no-await-in-loop -- a write that lost a race reads again before it retries */

const MARGIN = 1.2
const CACHE_MS = 30_000
/** Use older than this many days is settled into the line, well inside the 62 days of use kept. */
const SETTLE_DAYS = 7
const NEVER = '9999-12-31T00:00:00.000Z'

export const balance_key = phone => `billing/${phone}/balance.html`

/**
 * @typedef {{ id: string, amount: number, at: string }} Pack
 * @typedef {{ amount: number, through: string }} Settled
 * @typedef {{ packs: Pack[], settled: Settled }} Balance
 */

/** @returns {Balance} */
export const empty_balance = () => ({
  packs: [],
  settled: { amount: 0, through: '' }
})

/** @param {Balance} balance */
export const balance_html = ({ packs, settled }) =>
  packs.map(pack => item_html('pack', pack)).join('') +
  item_html('settled', settled)

/** @returns {Balance} */
export const read_balance = html => {
  const settled = read_item(html, 'settled')
  return {
    packs: read_items(html, 'pack').map(pack => ({
      id: pack.id,
      amount: Number(pack.amount),
      at: pack.at
    })),
    settled: settled
      ? { amount: Number(settled.amount), through: settled.through }
      : empty_balance().settled
  }
}

/** What a person pays for a model cost. */
export const charge = cost => cost * MARGIN

/**
 * A pack bought; a pack already held by its payment id adds nothing.
 * @param {Balance} balance
 * @param {Pack} pack
 */
export const add_pack = (balance, pack) =>
  balance.packs.some(held => held.id === pack.id)
    ? balance
    : { ...balance, packs: [...balance.packs, pack] }

/**
 * What is left: every pack, less the settled amount, less the charge for use
 * after the settled day.
 * @param {Balance} balance
 * @param {number} since what use after `settled.through` was charged
 */
export const balance_left = (balance, since) =>
  balance.packs.reduce((sum, pack) => sum + pack.amount, 0) -
  balance.settled.amount -
  since

/**
 * Move the settled line to `through`, adding the charge for use from the old
 * line up to it.
 * @param {Balance} balance
 * @param {number} used the charge for use after the old line, through `through`
 * @param {string} through YYYY-MM-DD
 */
export const settle = (balance, used, through) => ({
  ...balance,
  settled: { amount: balance.settled.amount + used, through }
})

const day_of = at => new Date(at).toISOString().slice(0, ISO_DATE)
const next_day = day =>
  day_of(new Date(`${day}T00:00:00Z`).getTime() + MS_PER_DAY)

/**
 * The first day whose use is not settled: the day after the line, or the
 * first pack's day. Empty when nothing was bought.
 * @param {Balance} balance
 */
const since_day = balance =>
  balance.settled.through
    ? next_day(balance.settled.through)
    : (balance.packs.map(pack => day_of(pack.at)).sort()[0] ?? '')

/**
 * The paid part of a plan, read from the balance: the credit not yet settled,
 * counted from the first unsettled day. Null when nothing was bought.
 * @param {Balance} balance
 */
export const paid_from = balance => {
  const start = since_day(balance)
  if (!start) return null
  return {
    status: 'active',
    credit: balance_left(balance, 0),
    start,
    end: NEVER
  }
}

const TRIES = 5

/** Balance pages in storage, cached briefly per instance. */
export const balance_store = (storage, { ttl_ms = CACHE_MS } = {}) => {
  const cache = new Map()
  const fresh = async phone => {
    const page = await storage.get(balance_key(phone))
    return {
      balance: page
        ? read_balance(page.body.toString('utf8'))
        : empty_balance(),
      version: page?.version
    }
  }
  return {
    /** @returns {Promise<Balance>} */
    async get(phone) {
      const hit = cache.get(phone)
      if (hit && hit.at > Date.now() - ttl_ms) return hit.balance
      const { balance } = await fresh(phone)
      cache.set(phone, { balance, at: Date.now() })
      return balance
    },
    /**
     * Change a balance from its stored page, never a cached copy; a write
     * another server made first is read again and the change reapplied.
     * @param {string} phone
     * @param {(balance: Balance) => Balance} change
     * @returns {Promise<Balance>}
     */
    async update(phone, change) {
      for (let tries = 1; ; tries++) {
        const { balance, version } = await fresh(phone)
        const next = change(balance)
        try {
          await storage.put(
            balance_key(phone),
            balance_html(next),
            version ? { if_version: version } : { if_absent: true }
          )
          cache.set(phone, { balance: next, at: Date.now() })
          return next
        } catch (error) {
          if (error?.code !== 'conflict' || tries >= TRIES) throw error
        }
      }
    }
  }
}

/**
 * Settle use older than a week into the line, so a balance never sums more
 * than a week of use files.
 * @param {ReturnType<typeof balance_store>} balances
 * @param {{ spent_since: (phone: string, start: string, now?: Date) => Promise<{ paid: number }> }} ledger
 * @param {string} phone
 * @param {Date} [now]
 */
export const settle_due = async (balances, ledger, phone, now = new Date()) => {
  const balance = await balances.get(phone)
  const start = since_day(balance)
  const through = day_of(now.getTime() - SETTLE_DAYS * MS_PER_DAY)
  if (!start || start > through) return balance
  const until = new Date(`${through}T12:00:00Z`)
  const used = charge((await ledger.spent_since(phone, start, until)).paid)
  return await balances.update(phone, stored =>
    since_day(stored) === start ? settle(stored, used, through) : stored
  )
}
