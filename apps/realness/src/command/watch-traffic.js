import { balance_key, read_balance } from '#root/src/proxy/balance.js'
import { HOURS_PER_DAY, MS_PER_DAY, MS_PER_MINUTE } from '#root/lib/units.js'
import {
  aggregate_trend,
  cache_bounds,
  default_cache_path,
  default_host,
  default_project_id,
  read_jsonl_cache
} from '#root/tools/ops/hosting-traffic.js'

const DAYS = 30
const WEEK = 7
const WEEKS = 2
const DATE_END = 10

/**
 * @param {string} iso
 * @param {number} [shift]
 */
const local_date = (iso, shift = 0) => {
  const at = new Date(new Date(iso).getTime() + shift)
  const offset = at.getTimezoneOffset() * MS_PER_MINUTE
  return new Date(at.getTime() - offset).toISOString().slice(0, DATE_END)
}

/**
 * The same readings `npm run traffic` prints, from the same aggregation:
 * people on the homepage, how many went deeper, and arrivals from other
 * sites, for this week and last, plus a daily homepage series. Periods the
 * archive does not reach are null, never zero.
 * @param {ReturnType<typeof read_jsonl_cache>} rows
 * @param {object} [options]
 * @param {string} [options.host]
 * @param {number} [options.now]
 */
export const traffic_summary = (
  rows,
  { host = default_host, now = Date.now() } = {}
) => {
  const { oldest, newest } = cache_bounds(rows)
  const shared = { host, include_bots: false, all_paths: false, now, oldest }
  const [previous, week] = aggregate_trend(rows, {
    ...shared,
    days: WEEK,
    buckets: WEEKS
  })
  const midnight = new Date(now)
  midnight.setHours(HOURS_PER_DAY, 0, 0, 0)
  const daily = aggregate_trend(rows, {
    ...shared,
    now: midnight,
    days: 1,
    buckets: DAYS
  })
    .filter(day => day.covered)
    .map(day => ({
      date: local_date(day.end, -MS_PER_DAY / 2),
      people: day.landed
    }))
  return {
    people: week.landed,
    deeper: week.deeper,
    outside: week.outside,
    previous: previous.covered ? previous.landed : null,
    daily,
    newest
  }
}

const PAID_DAYS = 30

/**
 * Paying people from their balance pages: a bought pack has a Stripe payment
 * id, a granted one starts \`grant-\`. Revenue is packs bought in the last 30
 * days. No Stripe call.
 * @param {{ ls: (path: string) => Promise<string[]>, cat: (path: string) => Promise<Buffer> }} store
 * @param {number} [now]
 */
export const read_plans = async (store, now = Date.now()) => {
  const since = now - PAID_DAYS * MS_PER_DAY
  const listed = await store.ls('can://billing/').catch(() => [])
  const balances = await Promise.all(
    listed
      .filter(name => name.endsWith('/'))
      .map(async name => {
        const html = await store
          .cat(`can://${balance_key(name.replace(/\/$/, ''))}`)
          .catch(() => null)
        return html ? read_balance(html.toString('utf8')) : null
      })
  )
  const held = balances.flatMap(balance =>
    balance?.packs.length ? [balance] : []
  )
  const bought = held.map(balance =>
    balance.packs.filter(
      pack => !pack.id.startsWith('grant-') && Date.parse(pack.at) >= since
    )
  )
  const paying = bought.filter(packs => packs.length).length
  return {
    paying,
    granted: held.length - paying,
    revenue: bought.flat().reduce((sum, pack) => sum + pack.amount, 0)
  }
}

/**
 * Read the local traffic archive; never calls gcloud.
 * @param {object} [options]
 * @param {string} [options.path]
 * @param {number} [options.now]
 */
export const read_traffic = ({ path, now = Date.now() } = {}) => {
  const file =
    path ?? default_cache_path(default_project_id(), default_host, false)
  const rows = read_jsonl_cache(file)
  if (!rows.length) throw new Error('no traffic archive; run npm run traffic')
  return traffic_summary(rows, { now })
}
