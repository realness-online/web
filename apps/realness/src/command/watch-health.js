import {
  harness_root,
  runtime_sessions_path
} from '#root/src/harness/settings.js'
import { phone_of } from '#root/src/files/client.js'
import { ISO_DATE, MS_PER_SECOND } from '#root/lib/units.js'
import {
  halo_state as lifecycle_state,
  read_lifecycle
} from '#root/src/sync/halo-lifecycle.js'
import { read_status } from '#root/src/sync/halo-status.js'
import { HTTP } from '#root/lib/http.js'
import { local_plan, local_request } from './local-stack.js'
/* eslint-disable no-await-in-loop -- reads are paced one at a time to keep the sync service quiet */

export { read_status }

const QUIET_AFTER_MS = 120_000

const number = value => (Number.isFinite(Number(value)) ? Number(value) : null)

/**
 * The people an operator watches. With no named person, the token's own phone
 * is the one person this harness can read.
 */
export const people_for = (who, named = []) =>
  named.length ? named : [who?.phone].filter(Boolean)

/** A halo's state word from its age and actor counts, busiest first. */
const halo_state = ({ quiet, running, idle, stopped }) => {
  if (quiet) return 'quiet'
  if (running > 0) return 'running'
  if (idle > 0) return 'idle'
  if (stopped > 0) return 'sleeping'
  return 'unknown'
}

/** One `{ status, at }` result per read, so a failure shows its own age. */
/**
 * Panels may be sync or async; awaiting a plain value is the same thing.
 * @template T
 * @param {() => Promise<T> | T} read
 * @param {() => string} [at]
 * @returns {Promise<T | { status: string, error: string, at: string }>}
 */
const attempt = async (read, at = () => new Date().toISOString()) => {
  try {
    return { ...(await read()), status: 'ok', at: at() }
  } catch (error) {
    return { status: 'failed', error: error.message, at: at() }
  }
}

/** Halo records: running, sleeping, or quiet, from the stored record's age. */ const halos_panel =
  async ({ store, now = Date.now(), quiet_ms }) => {
    const listed = await store.ls('can://halos/')
    const names = listed
      .filter(name => name.endsWith('/'))
      .map(name => name.slice(0, -1))
    const rows = []
    for (const name of names) {
      const page = await store
        .cat(`can://halos/${name}/status.html`)
        .catch(() => null)
      const values = page
        ? (read_status(page.toString('utf8')).halo ?? {})
        : null
      const life = await store
        .cat(`can://halos/${name}/lifecycle.html`)
        .catch(() => null)
      const planned = lifecycle_state({
        lifecycle: life ? read_lifecycle(life.toString('utf8')) : null,
        checked: values?.checked ?? '',
        now,
        quiet_ms
      })
      const at = Date.parse(values?.checked ?? '')
      if (
        planned === 'parked' ||
        planned === 'starting' ||
        planned === 'stopping'
      ) {
        rows.push({
          name,
          state: planned,
          age_s: Number.isFinite(at)
            ? Math.max(0, Math.floor((now - at) / MS_PER_SECOND))
            : null,
          detail: null
        })
        continue
      }
      if (!values || !Number.isFinite(at)) {
        rows.push({
          name,
          state: 'quiet',
          age_s: null,
          detail: values ? 'unreadable timestamp' : 'no record'
        })
        continue
      }
      const age_s = Math.max(0, Math.floor((now - at) / MS_PER_SECOND))
      const quiet = age_s * MS_PER_SECOND > quiet_ms
      const running = number(values.actors_running) ?? 0
      const idle = number(values.actors_idle) ?? 0
      const stopped = number(values.actors_stopped) ?? 0
      const state = halo_state({ quiet, running, idle, stopped })
      rows.push({
        name,
        state,
        age_s,
        checked: values.checked,
        actors: { running, idle, stopped },
        loops: number(values.loops_running),
        apps: number(values.apps),
        mem_free: number(values.mem_available) ?? number(values.mem_free),
        mem_total: number(values.mem_total),
        volume_free: number(values.volume_free),
        volume_size: number(values.volume_size),
        detail: quiet ? `quiet for ${age_s}s` : null,
        errors: values.resource_error ? [values.resource_error] : []
      })
    }
    return { rows, names }
  }

/**
 * The local halo, asked over HTTP rather than read from a synced report, so a
 * halo that `npm run local` started shows even when it publishes nothing.
 * @param {(url: string) => Promise<{ status?: number, body: string } | null>} [request]
 */
export const local_halo_panel = async (request = local_request) => {
  const service = local_plan().services.find(service => service.name === 'halo')
  const url = service?.url
  if (!url)
    return { url: null, state: 'unknown', answering: false, actors: null }
  const reply = await request(url).catch(() => null)
  if (!reply) return { url, state: 'sleeping', answering: false, actors: null }
  if (reply.status !== HTTP.OK)
    throw new Error(`the local halo answered ${reply.status}`)
  const health = JSON.parse(reply.body)
  const counts = health.actors ?? {}
  const state = halo_state({
    quiet: false,
    running: counts.running ?? 0,
    idle: counts.idle ?? 0,
    stopped: counts.stopped ?? 0
  })
  return {
    url,
    state: state === 'unknown' ? 'sleeping' : state,
    answering: true,
    actors: counts,
    seed: health.seed?.built ? 'built' : 'unbuilt'
  }
}

/**
 * Every local service with an address, asked the same way as the halo, so the
 * watch shows the whole stack as one section.
 * @param {(url: string) => Promise<{ status?: number, body: string } | null>} [request]
 */
export const local_services_panel = async (request = local_request) => {
  const services = local_plan().services.filter(service => service.url)
  const rows = await Promise.all(
    services.map(async service => {
      const reply = await request(String(service.url)).catch(() => null)
      return {
        name: service.name,
        url: service.url,
        state: reply?.status === HTTP.OK ? 'running' : 'sleeping'
      }
    })
  )
  return { rows }
}

/** Model spend: the operator's own ledger, read the way the proxy writes it. */
/**
 * @typedef {{ tokens: number, cost: number }} SpendSum
 * @typedef {{ day: SpendSum, month: SpendSum, daily: SpendSum[] }} Spend
 * @typedef {{ day: string, people: number, totals: object, by_model: object[], by_provider: object[], by_client: object[] }} ModelReport
 *
 * @param {object} options
 * @param {object} options.store
 * @param {string[]} options.people
 * @param {{ spent: (phone: string) => Promise<Spend>, report?: (day: string) => Promise<ModelReport> }} options.ledger
 * @param {string[]} [options.named]
 */
const cost_panel = async ({ store, people, ledger, named = [] }) => {
  const rows = []
  for (const phone of people) {
    const spent = await ledger.spent(phone)
    rows.push({
      phone,
      day: spent.day,
      month: spent.month,
      daily: spent.daily ?? [],
      named: named.includes(phone)
    })
  }
  return { rows }
}

/** All people's model calls today: errors, latency tail, cache use. */
const model_panel = ({ ledger, day }) => ledger.report(day)

/**
 * When the newest session in a listing began, from its name's timestamp.
 * @param {string[]} names
 * @returns {string | null}
 */
export const newest_session = names => {
  const stamps = names
    .flatMap(name => {
      const found = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(name)
      if (!found) return []
      const [, day, hour, minute, second] = found
      return [`${day}T${hour}:${minute}:${second}Z`]
    })
    .sort()
  return stamps.at(-1) ?? null
}

/**
 * Sync: each folder's listing, plus the logged checks of the Mac's sync.
 * @param {{ store: any, who: any, records?: Record<string, any>, passes?: () => Promise<Record<string, string>[]> }} options
 */
const sync_panel = async ({
  store,
  who,
  records = {},
  passes = () => Promise.resolve([])
}) => {
  const saved = Object.keys(records)
  const folders = saved.length
    ? [...new Set(saved)]
    : [`can://~/${runtime_sessions_path(harness_root())}/`]
  const rows = []
  for (const folder of folders) {
    let error = null
    const listed = await store.ls(folder).catch(thrown => {
      error = thrown.message
      return null
    })
    const record = records[folder] ?? null
    rows.push({
      folder: folder.replace('can://~/', ''),
      files: listed ? undefined : null,
      listing: Boolean(listed),
      error,
      newest: newest_session(listed ?? []),
      last_sync: record?.at ?? null,
      state: (record && 'running') || (listed && 'idle') || 'quiet'
    })
  }
  return { rows, passes: await passes(), who: who?.phone ?? null }
}

/** Sign-on: whether a token exists and what it names. No call of its own. */
const sign_on_panel = ({ who, service }) => {
  if (!who?.phone)
    return {
      rows: [],
      state: 'unknown',
      detail: 'no token; run realness login'
    }
  return {
    rows: [
      {
        phone: who.phone,
        expires_at: who.exp
          ? new Date(who.exp * MS_PER_SECOND).toISOString()
          : null
      }
    ],
    state: 'running',
    detail: service ?? null
  }
}

/** Publishing: what each person has under `sites/`. */
const publish_panel = async ({ store, people }) => {
  const rows = []
  for (const phone of people) {
    const listed = await store.ls(`can://sites/${phone}/`).catch(() => null)
    rows.push({
      phone,
      sites: listed ? listed.filter(name => name.endsWith('/')).length : null,
      state: listed ? 'running' : 'unknown',
      detail: listed ? null : 'no site folder'
    })
  }
  return { rows }
}

/**
 * One health snapshot. `now` and `at` are injectable so the shape is tested
 * without a clock. A panel failure leaves the other panels usable.
 * @param {object} options
 * @param {object} options.store
 * @param {string | null} [options.token]
 * @param {{ spent: (phone: string) => Promise<Spend>, report?: (day: string) => Promise<ModelReport> }} options.ledger
 * @param {string[]} [options.named]
 * @param {object} [options.records]
 * @param {() => Promise<Record<string, string>[]>} [options.passes]
 * @param {string | null} [options.service]
 * @param {number} [options.quiet_ms]
 * @param {number} [options.now]
 * @param {() => string} [options.at]
 * @param {{ billing: () => Promise<object>, services: () => Promise<object>, resources?: () => Promise<object>, traffic?: () => Promise<object>, plans?: () => Promise<object> } | null} [options.cloud]
 * @param {(url: string) => Promise<{ status?: number, body: string } | null>} [options.request]
 * @param {(name: string, state: 'reading' | 'done' | 'failed') => void} [options.on_step]
 */
export const health_snapshot = async ({
  store,
  token = null,
  ledger,
  named = [],
  records = {},
  passes = () => Promise.resolve([]),
  service = null,
  quiet_ms = QUIET_AFTER_MS,
  now = Date.now(),
  at = () => new Date(now).toISOString(),
  cloud = null,
  request = local_request,
  on_step = () => {}
}) => {
  const who = who_from(token)
  const people = people_for(who, named)
  /** @param {string} name @param {() => any} read */
  const step = async (name, read) => {
    on_step(name, 'reading')
    const result = await attempt(read, at)
    on_step(name, result.status === 'ok' ? 'done' : 'failed')
    return result
  }
  const panels = /** @type {Record<string, unknown>} */ ({
    halos: await step('halos', () => halos_panel({ store, now, quiet_ms })),
    local: await step('this Mac', () => local_halo_panel(request)),
    local_services: await step('local services', () =>
      local_services_panel(request)
    ),
    cost: await step('costs', () =>
      cost_panel({ store, people, ledger, named })
    ),
    sync: await step('sync', () => sync_panel({ store, who, records, passes })),
    sign_on: await step('sign-on', () => sign_on_panel({ who, service })),
    publish: await step('publish', () => publish_panel({ store, people }))
  })
  const [billing, services, resources] = await Promise.all([
    step('cloud bill', () =>
      cloud
        ? cloud.billing()
        : Promise.reject(new Error('cloud billing unavailable'))
    ),
    step('cloud services', () =>
      cloud
        ? cloud.services()
        : Promise.reject(new Error('cloud service status unavailable'))
    ),
    step('cloud machines', () =>
      cloud?.resources
        ? cloud.resources()
        : Promise.reject(new Error('cloud machine status unavailable'))
    )
  ])
  panels.billing = billing
  panels.services = services
  panels.resources = resources
  if (ledger?.report)
    panels.model = await step('model calls', () =>
      model_panel({
        ledger,
        day: new Date(now).toISOString().slice(0, ISO_DATE)
      })
    )
  if (cloud?.traffic) panels.traffic = await step('site traffic', cloud.traffic)
  if (cloud?.plans) panels.plans = await step('plans', cloud.plans)
  return { checked: new Date(now).toISOString(), who, people, panels }
}

/** The claims a token carries, locally, with no request. Null when unusable. */
export const who_from = token => {
  const phone = phone_of(token)
  if (!phone) return null
  let claims = {}
  try {
    claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
    )
  } catch {
    claims = {}
  }
  return { phone, exp: number(claims.exp) }
}
