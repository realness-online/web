import { read_status } from '#root/src/sync/halo-status.js'

/** What one halo hour costs us, from Google's bill; `npm run actor-price` checks it. */
export const ACTOR_HOUR_COST = 0.2827
/** Actor time each person runs free each day, at cost. */
export const FREE_ACTOR_DAY = 0.15
const CACHE_MS = 30_000
const ACTOR_MODEL = 'actor-time'

/**
 * Each halo's owner rows, read from its status page, cached briefly.
 * @param {{ list: (prefix: string) => Promise<{ folders: string[] }>, get: (key: string) => Promise<{ body: Buffer } | null> }} storage
 * @param {{ ttl_ms?: number, now?: () => number }} [options]
 */
export const halo_owners = (
  storage,
  { ttl_ms = CACHE_MS, now = Date.now } = {}
) => {
  /** @type {{ at: number, rows: Promise<Record<string, string>[]> } | null} */
  let cached = null
  const read = async () => {
    const { folders } = await storage.list('halos/')
    const pages = await Promise.all(
      folders.map(name => storage.get(`halos/${name}/status.html`))
    )
    return pages.flatMap(page =>
      page ? read_status(page.body.toString('utf8')).owners : []
    )
  }
  return () => {
    if (!cached || now() - cached.at > ttl_ms) {
      const rows = read()
      rows.catch(() => (cached = null))
      cached = { at: now(), rows }
    }
    return cached.rows
  }
}

/**
 * The paid usage row for one person's actor time on one day: its cost beyond
 * the free part, or null when the free part covers it.
 * @param {Record<string, string>[]} owners
 * @param {string} phone
 * @param {string} day YYYY-MM-DD
 */
export const actor_row = (owners, phone, day) => {
  const hours = owners
    .filter(row => row.owner === phone && row.day === day)
    .reduce((sum, row) => sum + (Number(row.actor_hours) || 0), 0)
  const cost = hours * ACTOR_HOUR_COST - FREE_ACTOR_DAY
  if (!(cost > 0)) return null
  return {
    model: ACTOR_MODEL,
    actor: '',
    payer: phone,
    via: '',
    plan: 'paid',
    status: 200,
    request_bytes: 0,
    reply_bytes: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    cached_tokens: 0,
    cache_write_tokens: 0,
    latency_ms: 0,
    cost,
    client: '',
    provider: '',
    call: `actor-time-${day}`
  }
}

/**
 * Whether a person may start actor time: inside today's free part, or with
 * credit left.
 * @param {{ rows: Record<string, any>[], credit_left: number }} today
 */
export const actor_time_allowed = ({ rows, credit_left }) =>
  !rows.some(row => row.model === ACTOR_MODEL) || credit_left > 0
