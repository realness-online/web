import { client } from '#root/src/files/client.js'
import { read_status } from '#root/src/sync/halo-status.js'
import {
  intent_now,
  lifecycle_html,
  lifecycle_key
} from '#root/src/sync/halo-lifecycle.js'
import {
  day_files,
  days_since,
  free_limits,
  month_days,
  read_filled_rows,
  sum_rows
} from '#root/src/proxy/usage.js'
import { limit_status } from '#root/src/proxy/billing.js'
import {
  balance_key,
  empty_balance,
  paid_from,
  read_balance
} from '#root/src/proxy/balance.js'
import { usage_stats } from '#root/src/proxy/report.js'
import { env_token, URLS } from './status.js'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  ACTOR_ACTIONS,
  request_html,
  request_key
} from '#root/src/sync/actor-request.js'
import { HTTP } from '#root/lib/http.js'
import { read_item } from '#root/lib/items.js'
import { ISO_DATE, ISO_MONTH, MS_PER_SECOND } from '#root/lib/units.js'
import { ACTOR } from '#root/lib/actor-states.js'
import { LOOP as LOOP_STATE } from '#root/lib/loop-states.js'
/* eslint-disable no-await-in-loop -- records are read one at a time to keep the sync service quiet */

const MONEY_PLACES = 4
const PERCENT = 100

const PHONE = /^\+[1-9]\d{6,14}$/
const LOOP = /^a-[a-f0-9]{12}$/
const HALO = /^[a-z0-9][a-z0-9-]{0,62}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_REPORT_DAYS = 31

/** A signed-in sync client for one environment. */
export const reader = async (
  env,
  { url = URLS[env], token = env_token(env) } = {}
) => {
  if (!url) throw new Error(`no sync URL for ${env}`)
  const bearer = await token()
  if (!bearer) throw new Error('not signed in; run realness <env> admin login')
  return client({ url, token: bearer })
}

const folders = async (sync, path) =>
  (await sync.ls(path))
    .filter(name => name.endsWith('/'))
    .map(name => name.slice(0, -1))

/** Unmasked halo records; output masks phones on the way out. */
export const halos = async (sync, name, now = Date.now()) => {
  const names = name ? [name] : await folders(sync, 'can://halos/')
  const out = []
  for (const halo_name of names) {
    if (!HALO.test(halo_name)) throw new Error('invalid halo name')
    const record = read_status(
      (await sync.cat(`can://halos/${halo_name}/status.html`)).toString('utf8')
    )
    const { halo } = record
    if (
      !halo ||
      halo.name !== halo_name ||
      !Number.isFinite(Date.parse(halo.checked))
    )
      throw new Error(`invalid status for ${halo_name}`)
    out.push({
      ...record,
      age_s: Math.max(
        0,
        Math.floor((now - Date.parse(halo.checked)) / MS_PER_SECOND)
      )
    })
  }
  return out
}

/** m7: sync's own verdict on which halos have stopped reporting. */
export const quiet_halos = async sync => {
  try {
    return JSON.parse(
      (await sync.cat('can://halos/quiet.json')).toString('utf8')
    )
  } catch (error) {
    if (error.status === HTTP.NOT_FOUND)
      return { setup: 'sync does not report halo health yet' }
    throw error
  }
}

/** Every actor any halo last reported, tagged with that halo. */
export const actors = async (sync, id, now) => {
  const rows = (await halos(sync, null, now)).flatMap(
    ({ halo, age_s, actors }) =>
      actors.map(actor => ({ ...actor, halo: halo.name, age_s }))
  )
  if (!id) return rows
  const found = rows.filter(actor => actor.id === id)
  if (!found.length) throw new Error(`no actor ${id}`)
  return found
}

const read_loop = html => {
  const item = read_item(html, 'loop')
  if (!item) return null
  /** @type {Record<string, string | number>} */
  const loop = { ...item }
  loop.goal ??= ''
  for (const name of ['depth', 'runs', 'tokens'])
    if (loop[name] !== undefined && loop[name] !== '')
      loop[name] = Number(loop[name])
  loop.halo = loop.halo ?? ''
  return loop
}

export const loops = async (sync, id) => {
  if (id && !LOOP.test(id)) throw new Error('invalid loop id')
  const ids = id
    ? [id]
    : (await folders(sync, 'can://loops/')).filter(name => LOOP.test(name))
  const out = []
  for (const loop_id of ids) {
    const loop = read_loop(
      (await sync.cat(`can://loops/${loop_id}/record.html`)).toString('utf8')
    )
    if (loop) out.push(loop)
  }
  return out.sort((a, b) => String(b.started).localeCompare(String(a.started)))
}

/** One person's ledger for one UTC day, with totals. */
export const usage = async (
  sync,
  phone,
  day = new Date().toISOString().slice(0, ISO_DATE)
) => {
  if (!PHONE.test(phone ?? ''))
    throw new Error('usage: realness <env> usage <phone> [--day=YYYY-MM-DD]')
  if (!DAY.test(day)) throw new Error('day must be YYYY-MM-DD')
  let files = []
  try {
    files = day_files(await sync.ls(`can://usage/${phone}/${day}/`))
  } catch (error) {
    if (error.status !== HTTP.NOT_FOUND) throw error
  }
  const pages = []
  for (const file of files) {
    const page = await sync
      .cat(`can://usage/${phone}/${day}/${file}`)
      .catch(error => {
        if (error.status !== HTTP.NOT_FOUND) throw error
      })
    pages.push(page?.toString('utf8') ?? '')
  }
  const rows = read_filled_rows(
    [pages.at(-1) ?? '', ...pages.slice(0, -1)].join(''),
    phone
  )
  const tokens = rows.reduce(
    (sum, row) => sum + row.prompt_tokens + row.completion_tokens,
    0
  )
  const cost = rows.reduce((sum, row) => sum + row.cost, 0)
  return { phone, day, calls: rows.length, tokens, cost, rows }
}

/**
 * b1e: one person's limits, use, and what is left, today, this month, and in
 * a paid period. The same status the proxy gives the person, warning included.
 */
export const limit = async (sync, phone, now = new Date()) => {
  if (!PHONE.test(phone ?? ''))
    throw new Error('usage: realness <env> limit <phone>')
  const missing = error => {
    if (error.status !== HTTP.NOT_FOUND) throw error
  }
  const days = await sync
    .ls(`can://usage/${phone}/`)
    .catch(error => (missing(error), []))
  const record = await sync
    .cat(`can://${balance_key(phone)}`)
    .catch(error => (missing(error), null))
  const paid = paid_from(
    record ? read_balance(record.toString('utf8')) : empty_balance()
  )
  const month = month_days(now)
  const wanted = [
    ...new Set([...(paid ? days_since(paid.start, now) : []), ...month])
  ].filter(day => days.includes(day) || days.includes(`${day}/`))
  const rows = new Map(
    await Promise.all(
      wanted.map(
        async day =>
          /** @type {[string, object[]]} */ ([
            day,
            (await usage(sync, phone, day)).rows
          ])
      )
    )
  )
  const total = list => sum_rows(list.flatMap(day => rows.get(day) ?? []))
  const spent = {
    day: total([month.at(-1)]),
    month: total(month),
    period: paid
      ? total(days_since(paid.start, now))
      : { tokens: 0, cost: 0, paid: 0 }
  }
  return { phone, ...limit_status({ free: free_limits(), paid }, spent) }
}

const days_ending = (end, count) => {
  const at = new Date(`${end}T00:00:00Z`)
  const days = []
  for (let back = count - 1; back >= 0; back--) {
    const day = new Date(at)
    day.setUTCDate(day.getUTCDate() - back)
    days.push(day.toISOString().slice(0, ISO_DATE))
  }
  return days
}

/**
 * Every person's calls, errors, latency, cache use, and cost for a range of
 * UTC days, grouped by model, provider, and client. Summary only: no rows.
 *
 * @param {object} sync
 * @param {{ day?: string, days?: string | number, now?: Date }} [options]
 */
export const report = async (sync, { day, days, now = new Date() } = {}) => {
  const end = day ?? now.toISOString().slice(0, ISO_DATE)
  const count = days === undefined ? 1 : Number(days)
  if (!DAY.test(end))
    throw new Error(
      'usage: realness <env> report [--day=YYYY-MM-DD] [--days=N]'
    )
  if (!Number.isInteger(count) || count < 1 || count > MAX_REPORT_DAYS)
    throw new Error(`days must be 1 to ${MAX_REPORT_DAYS}`)
  const wanted = days_ending(end, count)
  const people = await folders(sync, 'can://usage/').catch(() => [])
  const rows = []
  const daily = []
  for (const at of wanted) {
    const day_rows = []
    for (const phone of people)
      day_rows.push(...(await usage(sync, phone, at)).rows)
    rows.push(...day_rows)
    daily.push({ day: at, ...call_stats_only(day_rows) })
  }
  return {
    from: wanted[0],
    to: end,
    people: people.length,
    ...usage_stats(rows),
    daily
  }
}

/**
 * What each person cost this month: actor hours from every halo's last
 * report, and model cost from the proxy's usage rows.
 * @param {object} sync
 * @param {{ now?: Date }} [options]
 */
export const costs = async (sync, { now = new Date() } = {}) => {
  const end = now.toISOString().slice(0, ISO_DATE)
  const month = end.slice(0, ISO_MONTH)
  const wanted = days_ending(end, Number(end.slice(8)))
  /** @type {Map<string, { phone: string, actor_hours: number, calls: number, cost: number }>} */
  const people = new Map()
  const row = phone => {
    const found = people.get(phone) ?? {
      phone,
      actor_hours: 0,
      calls: 0,
      cost: 0
    }
    people.set(phone, found)
    return found
  }
  for (const { owners = [] } of await halos(sync, null, now.getTime()))
    for (const owner of owners)
      if (String(owner.day ?? '').startsWith(month))
        row(owner.owner).actor_hours += Number(owner.actor_hours) || 0
  for (const phone of await folders(sync, 'can://usage/').catch(() => []))
    for (const day of wanted) {
      const spent = await usage(sync, phone, day)
      row(phone).calls += spent.calls
      row(phone).cost += spent.cost
    }
  return {
    month,
    people: [...people.values()].sort((a, b) => b.cost - a.cost)
  }
}

const call_stats_only = rows => usage_stats(rows).totals

/**
 * What an admin may see of one person: actors, loops, today's usage.
 * @param {object} sync
 * @param {string} phone
 * @param {{ day?: string, now?: number }} [options]
 */
export const person = async (sync, phone, { day, now } = {}) => {
  if (!PHONE.test(phone ?? ''))
    throw new Error('usage: realness <env> person <phone>')
  const [all_actors, all_loops, spent] = await Promise.all([
    actors(sync, null, now),
    loops(sync),
    usage(sync, phone, day)
  ])
  const totals = {
    phone: spent.phone,
    day: spent.day,
    calls: spent.calls,
    tokens: spent.tokens,
    cost: spent.cost
  }
  return {
    phone,
    actors: all_actors.filter(actor => actor.owner === phone),
    loops: all_loops.filter(loop => loop.owner === phone),
    usage: totals
  }
}

const table = (rows, line) => (rows.length ? rows.map(line).join('\n') : 'none')

export const text = {
  actors: rows =>
    table(rows, a =>
      `${a.id}  ${a.halo}  owner ${a.owner || '-'}  ${a.state ?? a.status ?? ''}`.trimEnd()
    ),
  loops: rows =>
    table(
      rows,
      l =>
        `${l.id}  ${l.status}  ${l.runs ?? 0} runs  ${l.tokens ?? 0} tokens  owner ${l.owner || '-'}  ${l.goal.slice(0, 60)}`
    ),
  usage: u =>
    `${u.phone} ${u.day}: ${u.calls} calls, ${u.tokens} tokens, $${u.cost.toFixed(MONEY_PLACES)}`,
  costs: c =>
    [
      `${c.month}: ${c.people.length} people`,
      ...c.people.map(
        p =>
          `${p.phone}  ${p.actor_hours.toFixed(1)} actor hours  ${p.calls} calls  $${p.cost.toFixed(MONEY_PLACES)}`
      )
    ].join('\n'),
  report: r => {
    const pct = value => `${(value * PERCENT).toFixed(1)}%`
    const stat = s =>
      `${s.calls} calls, ${s.errors} errors (${pct(s.error_rate)}), p50 ${s.p50_ms}ms, p95 ${s.p95_ms}ms, $${s.cost.toFixed(MONEY_PLACES)}, cache ${pct(s.cache_hit_rate)}`
    const lines = [`${r.from}..${r.to}, ${r.people} people: ${stat(r.totals)}`]
    if (r.daily.length > 1)
      lines.push(...r.daily.map(day => `${day.day}: ${stat(day)}`))
    for (const [label, groups] of [
      ['model', r.by_model],
      ['provider', r.by_provider],
      ['client', r.by_client]
    ])
      for (const group of groups.slice(0, 5))
        lines.push(`${label} ${group.name}: ${stat(group)}`)
    return lines.join('\n')
  },
  limit: l => {
    const n = value =>
      value === null || value === undefined
        ? 'no limit'
        : `$${value.toFixed(MONEY_PLACES)}`
    const line = (name, part) =>
      `${name}: ${n(part.used)} of ${n(part.limit)} free use (${part.percent ?? 0}%), ${n(part.left)} left`
    const lines = [
      `${l.phone} on ${l.plan}`,
      line('today', l.free.day),
      line('month', l.free.month)
    ]
    if (l.paid)
      lines.push(
        `credit: $${l.paid.used.toFixed(2)} of $${l.paid.credit.toFixed(2)} (${l.paid.percent ?? 0}%), $${l.paid.left.toFixed(2)} left`
      )
    if (l.warn) lines.push(`warning: ${l.warn.message}`)
    return lines.join('\n')
  },
  person: p =>
    [
      `${p.phone}`,
      `actors: ${p.actors.length}`,
      `loops: ${p.loops.length}`,
      `usage: ${text.usage(p.usage)}`
    ].join('\n')
}

/** Ask the actor's halo to idle or stop it; returns the request. */
export const request_actor = async (sync, id, action, now = Date.now()) => {
  if (!ACTOR_ACTIONS.has(action))
    throw new Error(`usage: realness <env> actor idle|stop <id>`)
  const [actor] = await actors(sync, id, now)
  if (
    actor.state === ACTOR.states.stopped ||
    (action === 'idle' && actor.state === ACTOR.states.idle)
  )
    return { id, halo: actor.halo, action, already: actor.state }
  const request = {
    id: random_uuid(),
    action,
    requested: new Date(now).toISOString()
  }
  await sync.put(
    `can://${request_key(actor.halo, id)}`,
    Buffer.from(request_html(request))
  )
  return {
    id,
    halo: actor.halo,
    action,
    request: request.id,
    obeyed: "on the halo's next pass, within a minute"
  }
}

/** Ask a running loop to stop; the halo checks on its next probe. */
export const request_loop_stop = async (sync, id) => {
  const [loop] = await loops(sync, id)
  if (!loop) throw new Error(`no loop ${id}`)
  if (
    loop.status !== LOOP_STATE.states.running &&
    loop.status !== LOOP_STATE.states.starting
  )
    return { id, already: loop.status }
  await sync.put(
    `can://loops/${id}/stop.html`,
    Buffer.from(`<p>stop requested ${new Date().toISOString()}</p>\n`)
  )
  return { id, action: 'stop', obeyed: "on the halo's next probe" }
}

/** Record what the operator is doing to a halo, so monitors can tell parking from failure. */
export const record_intent = async (sync, name, intent, options = {}) => {
  if (!HALO.test(name)) throw new Error('invalid halo name')
  const record = intent_now(intent, { by: 'operator', ...options })
  await sync.put(
    `can://${lifecycle_key(name)}`,
    Buffer.from(lifecycle_html(record))
  )
  return record
}
