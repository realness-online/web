import { BUDGET_USD } from '#root/src/control/scale.js'
import {
  ISO_SECOND,
  ISO_TIME_START,
  MS_PER_MINUTE,
  MS_PER_SECOND
} from '#root/lib/units.js'
import { stripVTControlCharacters as strip_vt } from 'node:util'
import { fileURLToPath as file_u_r_l_to_path } from 'node:url'
import { load_theme } from '#root/themes/load.js'
import { oklch_hex } from '#root/lib/oklch.js'
import {
  braille_line,
  meter,
  fit_first,
  pack,
  panel_box,
  side_by_side,
  widest
} from './watch-graph.js'
import { size_class, stack } from './watch-layout.js'

const DEFAULT_WIDTH = 100
const DEFAULT_HEIGHT = 30
/** How often the start screen's spinner turns. */
const SPIN_MS = 100
/** The start screen's text width, to center it. */
const SPLASH_WIDTH = 30
const PANEL_WIDTH = 40
const LABEL_SHARE = 0.35
const PHONE_TAIL = 3
const METER_MIN = 4
const METER_MAX = 20
const METER_LABEL = 24
const GRAPH_ROWS = 4
const FAST_MS = 15_000
const SLOW_MS = 300_000
const INTERVALS = [
  ['u', '15s', FAST_MS],
  ['m', '60s', MS_PER_MINUTE],
  ['h', '5m', SLOW_MS]
]
const ESC = '\x1b['
const RESET = `${ESC}0m`
const BOX_SIDES = 4
const SPEND_MAX = 16
const DAILY_ROWS = 7
const DAILY_MAX = 12
const MIX_CELLS = 8
const SYNC_OLD_MS = 3_600_000
const SYNC_STALE_MS = 86_400_000
const SYNC_HOURS = 24
const SYNC_HOUR_MS = 3_600_000
const SPARK = ' ▁▂▃▄▅▆▇█'
const MS_PER_DAY = 86_400_000
const MODEL_CALLS_CELLS = 6
const MODEL_LATENCY_CELLS = 4
const LATENCY_FAST_MS = 1000
const LATENCY_SLOW_MS = 3000
const BOX_BORDERS = 2
const TREND_ROWS = 2
const TREND_MAX = 8
const EIGHTHS = 8
const MEDIUM_TIER = 1
const COST_ROWS = 6
const COST_MAX = 12
const MODEL_ROWS = 3
const MODEL_MAX = 8
const WIDE_COLUMNS = 3
const RIGHT_MAX_SHARE = 0.42
const RIGHT_MIN = 30
const MACHINE_METER = 6
const NAME_MIN = 4
const GB = 1_073_741_824
const BUDGET_WARN_SHARE = 0.8
const BUDGET_OVER_SHARE = 0.95
const FULL_SHARE = 0.9
const WARN_SHARE = 0.75
const MILLION = 1_000_000
const THOUSAND = 1000
const HALO_METER = 6
const ONE_DECIMAL_BELOW = 10
const DAYS_FALLBACK = 30
const HEX = 16
const { palette } = load_theme(
  file_u_r_l_to_path(new URL('../../themes/realness', import.meta.url)),
  'realness'
)
/**
 * A palette material as a 24-bit foreground escape body.
 * @param {string} name
 */
const material = name => {
  const [, ...lch] =
    palette.match(
      new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)`)
    ) ?? []
  if (!lch.length) throw new Error(`unknown material: ${name}`)
  const hex = oklch_hex(...lch.map(Number))
  return `38;2;${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), HEX)).join(';')}`
}

const UP = material('water-lighten')
const BUSY = material('ochre')
const ASLEEP = material('graphite-lighten')
const COLORS = {
  running: UP,
  sleeping: ASLEEP,
  parked: ASLEEP,
  starting: BUSY,
  stopping: BUSY,
  idle: BUSY,
  quiet: BUSY,
  failed: material('clay-lighten'),
  unknown: '90',
  border: material('clay-fill'),
  title: material('clay-lighten'),
  local_border: material('water-fill'),
  local_title: material('water-lighten')
}

/** What each light means, in the order a state gets worse. */
const KEY = [
  ['running', 'up'],
  ['idle', 'quiet'],
  ['sleeping', 'asleep'],
  ['failed', 'down'],
  ['unknown', 'no report']
]

/**
 * The legend for the health lights, wrapped to the box.
 * @param {number} width
 * @param {boolean} on
 */
export const key_lines = (width, on) =>
  pack(
    KEY.map(([state, word]) => `${light(state, on)} ${word}`),
    width,
    '  '
  )

/** Health light shapes, so a state reads without its color. */
const LIGHTS = {
  running: '●',
  idle: '◐',
  quiet: '◐',
  sleeping: '○',
  failed: '✕',
  unknown: '?'
}

/**
 * A health light: its shape, in its state color.
 * @param {string} state
 * @param {boolean} on
 */
const light = (state, on) => paint(LIGHTS[state] ?? LIGHTS.unknown, state, on)

export const color_enabled = (env = process.env, stream = process.stdout) =>
  env.NO_COLOR !== '1' && stream.isTTY !== false && env.TERM !== 'dumb'

/** Wrap text in a state color; unknown and quiet are dim. */
export const paint = (text, state, on = true) =>
  on && COLORS[state] ? `${ESC}${COLORS[state]}m${text}${RESET}` : String(text)

const width_of = text => [...strip_vt(text)].length

const fit = (text, width) => {
  if (width_of(text) <= width) return text
  const chars = [...strip_vt(text)]
  return `${chars.slice(0, Math.max(0, width - 1)).join('')}…`
}

/** Clip a row to the terminal, so a long line never wraps into the next. */
const clip = (text, width) =>
  width_of(text) <= width ? text : fit(text, width)

/**
 * A dim label above clipped data rows, with no filled background.
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.detail]
 * @param {string[]} [options.lines]
 * @param {number} [options.width]
 * @param {boolean} [options.on]
 */
export const panel = ({
  title,
  detail = '',
  lines = [],
  width = PANEL_WIDTH,
  on = true
}) => {
  const inner = Math.max(8, width - 2)
  const head = `${title}${detail ? ` ${detail}` : ''}`
  const out = [paint(fit(head, inner), 'unknown', on)]
  for (const line of lines) out.push(clip(line, inner))
  return out
}

const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

/** A service's state word; `missing` says how to show one never deployed. */
const service_state = (service, missing) => {
  if (!service.found) return missing
  return service.ready ? 'ready' : 'not ready'
}

const age = seconds => {
  if (seconds === null || seconds === undefined) return '-'
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`
  if (seconds < SECONDS_PER_HOUR)
    return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m`
  return `${Math.floor(seconds / SECONDS_PER_HOUR)}h`
}

const local_time = iso =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })

const usd = value => `$${Number(value).toFixed(2)}`

/** Wrap long text after a space where one fits, splitting a word otherwise. */
const wrap = (text, width) => {
  const size = Math.max(1, width)
  const chars = [...String(text)]
  const rows = []
  let at = 0
  while (at < chars.length) {
    let cut = Math.min(chars.length, at + size)
    if (cut < chars.length) {
      let space = cut
      while (space > at && chars[space - 1] !== ' ') space--
      if (space > at) cut = space
    }
    rows.push(chars.slice(at, cut).join(''))
    at = cut
  }
  return rows.length ? rows : ['']
}

/**
 * A row of Braille trend lines, or one empty row when there is nothing to plot
 * or no finite width to plot it in.
 * @param {number[]} values
 * @param {number} width
 * @param {number} rows
 * @param {boolean} on
 */
const trend = (values, width, rows, on) =>
  values.length && Number.isFinite(width)
    ? braille_line(values, Math.max(1, width), rows).map(row =>
        paint(row, 'running', on)
      )
    : ['']

/**
 * Relative bars show cost drivers; the dollar values remain exact to cents.
 * The smallest cost still draws a sliver, and a credit draws in its own color
 * beside its negative amount.
 * @param {{ service: string, net: number }[]} rows
 * @param {number} [width]
 * @param {number} [lines] rows to fill, the folded Other row included
 * @param {boolean} [on]
 */
export const cost_bars = (
  rows,
  width = DEFAULT_WIDTH,
  lines = COST_ROWS,
  on = false
) => {
  const sums = new Map()
  for (const row of rows)
    sums.set(row.service, (sums.get(row.service) ?? 0) + row.net)
  const costs = [...sums]
    .filter(([, cost]) => cost !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  if (!costs.length) return ['No net charges recorded']
  const folded = costs.length > lines
  const shown = costs.slice(0, folded ? Math.max(1, lines - 1) : lines)
  if (folded)
    shown.push([
      'Other',
      costs.slice(shown.length).reduce((sum, [, cost]) => sum + cost, 0)
    ])
  const label_width = Math.min(
    Math.max(...shown.map(([label]) => label.length)),
    Math.max(8, Math.floor(width * LABEL_SHARE))
  )
  const money_width = Math.max(...shown.map(([, cost]) => usd(cost).length))
  const bar_width = Math.max(1, width - label_width - money_width - 3)
  const maximum = Math.max(...shown.map(([, cost]) => Math.abs(cost)))
  const sliver = 1 / (bar_width * EIGHTHS)
  return shown.map(
    ([label, cost]) =>
      `${fit(label, label_width).padEnd(label_width)} ${usd(cost).padStart(money_width)} ${paint(meter(Math.max(sliver, Math.abs(cost) / maximum), bar_width), cost < 0 ? 'sleeping' : 'running', on)}`
  )
}

export const billing_lines = (
  result,
  width = DEFAULT_WIDTH,
  on = true,
  now = Date.now()
) => {
  if (result?.status !== 'ok')
    return [paint('unavailable - cloud bill not included', 'failed', on)]
  const exports = result.exports ?? []
  if (!exports.length)
    return [paint('unavailable - no billing export data', 'failed', on)]
  const total = exports.reduce((sum, bill) => sum + bill.total, 0)
  const days = new Map()
  for (const bill of exports)
    for (const day of bill.daily ?? [])
      days.set(day.date, (days.get(day.date) ?? 0) + day.cost)
  const daily = [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, cost]) => ({ date, cost }))
  return [
    `month ${usd(total)}  cloud charges after credits`,
    ...spend_numbers(daily),
    ...spend_line(daily, width, on),
    '',
    'Largest costs this month',
    ...cost_bars(
      exports.flatMap(bill => bill.rows),
      width
    )
  ]
}

export const resource_lines = (result, width = DEFAULT_WIDTH, on = true) => {
  if (result?.status !== 'ok')
    return [paint('unavailable - cloud machine and disk state', 'failed', on)]
  const inventories = result.inventories ?? []
  const instances = inventories.flatMap(item => item.instances)
  const disks = inventories.flatMap(item => item.disks)
  const running = instances.filter(row => row.status === 'RUNNING').length
  const stopped = instances.filter(row => row.status === 'TERMINATED').length
  const meter_width = Math.max(
    METER_MIN,
    Math.min(METER_MAX, width - METER_LABEL)
  )
  const lines = [
    instances.length
      ? `${paint(meter(running / instances.length, meter_width), running ? 'running' : 'sleeping', on)} ${running} running cloud machines  ${stopped} stopped`
      : `${running} running cloud machines  ${stopped} stopped`
  ]
  for (const row of instances) {
    const state = row.status === 'RUNNING' ? 'running' : 'stopped'
    lines.push(
      ...wrap(`${row.name}  ${state}`, width).map(line =>
        paint(line, row.status === 'TERMINATED' ? 'sleeping' : 'idle', on)
      )
    )
  }
  const size = disks.reduce((sum, row) => sum + row.size_gb, 0)
  lines.push(
    disks.length
      ? `${disks.length} disks / ${size} GB retained - storage charges continue`
      : 'No persistent disks found'
  )
  const unattached = disks.filter(disk => !disk.attached.length)
  if (unattached.length)
    lines.push(paint(`${unattached.length} disks are unattached`, 'idle', on))
  return lines
}

const service_lines = (result, width = DEFAULT_WIDTH, on = true) => {
  if (result?.status !== 'ok')
    return [
      paint('unavailable - cloud service status', 'failed', on),
      ...wrap(result?.error ?? 'no service source', width)
    ]
  return (result.rows ?? []).flatMap(row =>
    wrap(
      `${row.name}  ${service_state(row, 'missing')}${row.project ? `  ${row.project}` : ''}`,
      width
    ).map(line =>
      paint(line, row.found && row.ready ? 'running' : 'failed', on)
    )
  )
}

const count = value =>
  value === null || value === undefined ? '-' : String(value)

export const halo_lines = (rows = [], on = true) =>
  rows.length
    ? rows.map(row => {
        const actors = row.actors
          ? `${row.actors.running} running, ${row.actors.idle} idle, ${row.actors.stopped} stopped`
          : '-'
        const text = `${row.name}  ${row.state}  report ${age(row.age_s)} ago  ${actors}`
        return `${paint(text, row.state, on)}${row.detail ? paint(`  ${row.detail}`, 'unknown', on) : ''}`
      })
    : ['no halo records']

/** Latest day, daily average, and peak day, aligned as a numeric panel. */
const spend_numbers = (daily = []) => {
  if (!daily.length) return []
  const costs = daily.map(day => day.cost)
  const peak = daily.reduce((top, day) => (day.cost > top.cost ? day : top))
  const cells = [
    ['latest', usd(costs.at(-1))],
    ['avg/day', usd(costs.reduce((sum, cost) => sum + cost, 0) / costs.length)],
    ['peak', `${usd(peak.cost)} ${peak.date.slice(5)}`]
  ]
  return [cells.map(([label, value]) => `${label} ${value}`).join('   ')]
}

/** Daily cloud cost as a Braille line, labelled with its high and low. */
const spend_line = (daily = [], width = 80, on = true, height = GRAPH_ROWS) => {
  if (!daily.length) return ['daily history unavailable']
  const costs = daily.map(day => day.cost)
  const high = usd(Math.max(...costs))
  const low = usd(Math.min(...costs))
  const label = Math.max(high.length, low.length)
  const cells = Math.max(1, width - label - 3)
  const plot = braille_line(costs, cells, height)
  const peak_at = costs.indexOf(Math.max(...costs))
  const peak_date = daily[peak_at].date.slice(5)
  const peak_cell =
    costs.length > 1
      ? Math.floor(((peak_at / (costs.length - 1)) * (cells * 2 - 1)) / 2)
      : 0
  const date_at = Math.max(
    0,
    Math.min(
      cells - peak_date.length,
      peak_cell - Math.floor(peak_date.length / 2)
    )
  )
  return [
    `${' '.repeat(label + 3 + date_at)}${paint(peak_date, 'unknown', on)}`,
    ...plot.map((row, at) => {
      let axis = ''
      if (at === 0) axis = high
      else if (at === plot.length - 1) axis = low
      return `${axis.padStart(label)} ┤ ${paint(row, 'running', on)}`
    }),
    `${' '.repeat(label)}   ${daily[0].date.slice(5)} to ${daily.at(-1).date.slice(5)}; daily`
  ]
}

/** Daily cost bars share a zero baseline; narrow views sum adjacent days. */
export const spend_chart = (daily = [], width = 80) => {
  if (!daily.length) return ['daily history unavailable']
  const height = 4
  const peak = Math.max(...daily.map(day => Math.abs(day.cost)), 0)
  const label = usd(peak)
  const available = Math.max(1, width - label.length - 3)
  const stride = Math.max(1, Math.ceil(daily.length / available))
  const bins = []
  for (let at = 0; at < daily.length; at += stride)
    bins.push(
      daily.slice(at, at + stride).reduce((sum, day) => sum + day.cost, 0)
    )
  const maximum = Math.max(...bins.map(Math.abs), 0)
  const positive_peak = Math.max(...bins, 0)
  const negative_peak = Math.min(...bins, 0)
  const spacing = bins.length * 2 - 1 <= available ? ' ' : ''
  const rows = []
  for (let level = height; level > 0; level--) {
    const axis = level === height ? usd(positive_peak) : ''
    const bars = bins
      .map(cost =>
        cost > 0 && Math.ceil((cost / maximum) * height) >= level ? '#' : ' '
      )
      .join(spacing)
    rows.push(`${axis.padStart(label.length)} | ${bars}`)
  }
  rows.push(
    `${'$0'.padStart(label.length)} + ${'-'.repeat(bins.length + spacing.length * (bins.length - 1))}`
  )
  if (negative_peak < 0)
    for (let level = 1; level <= height; level++) {
      const axis = level === height ? usd(negative_peak) : ''
      const bars = bins
        .map(cost =>
          cost < 0 && Math.ceil((Math.abs(cost) / maximum) * height) >= level
            ? '-'
            : ' '
        )
        .join(spacing)
      rows.push(`${axis.padStart(label.length)} | ${bars}`)
    }

  rows.push(
    `${daily[0].date.slice(5)} to ${daily.at(-1).date.slice(5)}${stride > 1 ? `; ${stride}-day totals` : '; daily'}`
  )
  return rows
}

const spend_lines = (rows = [], width = 80) =>
  rows.length
    ? rows.flatMap(row => [
        `${row.phone.slice(0, 5)}...${row.phone.slice(-PHONE_TAIL)}  today ${usd(row.day.cost)}  month ${usd(row.month.cost)}`,
        ...(row.daily?.some(day => day.cost !== 0)
          ? spend_chart(row.daily, width)
          : [
              row.daily?.length
                ? 'No recorded model cost this month'
                : 'daily history unavailable'
            ])
      ])
    : ['no ledger for this token']

const percent = value => `${(Number(value) * PERCENT).toFixed(1)}%`
const millis = value => `${Math.round(value)}ms`

/**
 * The model totals, longest wording first, so a narrow box drops detail
 * instead of clipping it.
 * @param {any} report
 * @param {string} [prefix]
 */
const model_summary_rows = (report, prefix = '') => {
  const totals = report?.totals
  if (!totals?.calls) return [`${prefix}no model calls today`]
  const errors = `${totals.errors} ${totals.errors === 1 ? 'error' : 'errors'} (${percent(totals.error_rate)})`
  const calls = `${prefix}${totals.calls} calls  ${errors}`
  return [
    `${calls}  p50 ${millis(totals.p50_ms)}  p95 ${millis(totals.p95_ms)}  cache ${percent(totals.cache_hit_rate)}  ${usd(totals.cost)}`,
    `${calls}  p50 ${millis(totals.p50_ms)}  p95 ${millis(totals.p95_ms)}  ${usd(totals.cost)}`,
    `${calls}  p95 ${millis(totals.p95_ms)}  ${usd(totals.cost)}`,
    `${calls}  ${usd(totals.cost)}`,
    calls
  ]
}

/**
 * One row per model or client: a calls bar with the exact count, then a
 * latency bar with its p95. Cost stays in the totals line and the ledger.
 * @param {string} label
 * @param {{ name: string, calls?: number, errors?: number, p95_ms?: number, cost?: number }[]} rows
 * @param {number} width
 * @param {boolean} on
 * @param {number} limit
 */
export const model_bar_rows = (
  label,
  rows = [],
  width = DEFAULT_WIDTH,
  on = true,
  limit = MODEL_ROWS
) => {
  const shown = rows.slice(0, limit)
  if (!shown.length) return []
  const most = Math.max(1, ...shown.map(row => row.calls ?? 0))
  const slowest = Math.max(1, ...shown.map(row => row.p95_ms ?? 0))
  const names = Math.max(...shown.map(row => `${label} ${row.name}`.length))
  return shown.map(row => {
    const calls = row.calls ?? 0
    const slow = row.p95_ms ?? 0
    let state = 'running'
    if (slow > LATENCY_SLOW_MS) state = 'failed'
    else if (slow > LATENCY_FAST_MS) state = 'idle'
    const head = `${label} ${row.name}`.padEnd(names)
    const errors = row.errors
      ? ` ${row.errors} ${row.errors === 1 ? 'err' : 'errs'}`
      : ''
    return fit_first(
      [
        `${head}  ${paint(meter(calls / most, MODEL_CALLS_CELLS), 'running', on)} ${calls} ${calls === 1 ? 'call' : 'calls'}${errors} ${paint(meter(slow / slowest, MODEL_LATENCY_CELLS), state, on)} ${millis(slow)}`,
        `${head}  ${calls} ${calls === 1 ? 'call' : 'calls'}${errors} p95 ${millis(slow)} ${usd(row.cost)}`,
        `${head}  ${calls} ${calls === 1 ? 'call' : 'calls'}${errors}`,
        head
      ],
      width
    )
  })
}

/** Today's calls across people, plus the busiest models and clients. */
const model_lines = (
  report,
  on = true,
  width = DEFAULT_WIDTH,
  limit = MODEL_ROWS
) => {
  if (report?.status === 'failed')
    return [paint(`failed ${report.error}`, 'failed', on)]
  if (!report?.totals) return ['no model report']
  const lines = [
    paint(
      fit_first(model_summary_rows(report), width),
      report.totals.errors ? 'failed' : 'running',
      on
    )
  ]
  lines.push(...model_bar_rows('model', report.by_model, width, on, limit))
  lines.push(...model_bar_rows('client', report.by_client, width, on, limit))
  return lines
}

/** An age in whole days once it passes one. */
const fresh_age = millis => {
  const seconds = Math.floor(millis / MS_PER_SECOND)
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s ago`
  if (seconds < SECONDS_PER_HOUR)
    return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m ago`
  if (millis < MS_PER_DAY)
    return `${Math.floor(seconds / SECONDS_PER_HOUR)}h ago`
  return `${Math.floor(millis / MS_PER_DAY)}d ago`
}

/**
 * One cell per hour for the last day, taller for more files.
 * @param {number[]} counts
 */
const spark = counts => {
  const peak = Math.max(1, ...counts)
  return counts
    .map(count =>
      count
        ? SPARK[Math.max(1, Math.round((count / peak) * (SPARK.length - 1)))]
        : '·'
    )
    .join('')
}

/**
 * What the Mac's sync did: whether it checks, when a file last moved, and
 * files each way per hour over the last day.
 * @param {Record<string, string>[]} passes oldest first
 * @param {boolean} [on]
 * @param {number} [now]
 */
export const sync_pass_lines = (passes = [], on = true, now = Date.now()) => {
  const last = passes.at(-1)
  if (!last) return [paint('no sync checks logged yet', 'idle', on)]
  const checked = Math.max(0, now - Date.parse(last.at))
  let state = 'running'
  if (last.error || checked > SYNC_STALE_MS) state = 'failed'
  else if (checked > SYNC_OLD_MS) state = 'idle'
  const words = { running: 'working', idle: 'quiet', failed: 'stopped' }
  const moved = passes.filter(pass => Number(pass.up) + Number(pass.down) > 0)
  const last_move = moved.at(-1)
  const day = passes.filter(pass => now - Date.parse(pass.at) < MS_PER_DAY)
  const row = (label, key) => {
    const counts = Array(SYNC_HOURS).fill(0)
    for (const pass of day) {
      const ago = Math.floor((now - Date.parse(pass.at)) / SYNC_HOUR_MS)
      counts[SYNC_HOURS - 1 - Math.min(ago, SYNC_HOURS - 1)] += Number(
        pass[key]
      )
    }
    const total = counts.reduce((sum, count) => sum + count, 0)
    return `${label}  ${spark(counts)}  ${total} files`
  }
  const errors = day.filter(pass => pass.error).length
  const waiting = Number(last.waiting)
  const last_file = last_move
    ? fresh_age(now - Date.parse(last_move.at))
    : 'none'
  return [
    `${paint(`● ${words[state]}`, state, on)}  checked ${fresh_age(checked)}  last file ${last_file}`,
    row('to cloud', 'up'),
    row('to Mac  ', 'down'),
    `${paint(`waiting ${waiting}`, waiting ? 'failed' : 'unknown', on)}  ${paint(`errors ${errors}`, errors ? 'failed' : 'unknown', on)}`,
    ...(last.error ? [paint(`error: ${last.error}`, 'failed', on)] : [])
  ]
}

export const sync_lines = (rows = [], on = true, width = DEFAULT_WIDTH) => {
  if (!rows.length) return ['no folders configured']
  const unread = rows.filter(row => !row.listing)
  const missing = rows.filter(row => row.listing && !row.last_sync)
  const read = `${rows.length - unread.length}/${rows.length} readable`
  const lines = [
    fit_first(
      [
        `${read} folders; ${missing.length} without a local sync record`,
        `${read}; ${missing.length} without a record`,
        read
      ],
      width
    )
  ]
  for (const row of unread)
    lines.push(
      ...wrap(`Cannot read: ${row.folder}`, width).map(line =>
        paint(line, 'failed', on)
      )
    )
  for (const row of missing)
    lines.push(...wrap(`No local sync record: ${row.folder}`, width))
  return lines
}

const sign_on_lines = info =>
  info?.rows?.length
    ? info.rows.map(
        row =>
          `signed in  ${row.phone}  ${row.expires_at ? `until ${row.expires_at.slice(ISO_TIME_START, ISO_SECOND)}Z` : 'no expiry'}`
      )
    : [info?.detail ?? 'not signed in']

const publish_lines = (rows = []) =>
  rows.length
    ? rows.map(
        row =>
          `${row.phone}  sites ${count(row.sites)}${row.detail ? `  ${row.detail}` : ''}`
      )
    : ['nothing published']

const error_lines = (panel_result, on = true) =>
  panel_result?.status === 'failed'
    ? [
        paint(`failed ${panel_result.error}`, 'failed', on),
        paint(
          `last read ${panel_result.at?.slice(ISO_TIME_START, ISO_SECOND) ?? '-'}Z`,
          'unknown',
          on
        )
      ]
    : []

/** Ordered monitor rows, shared by rendering and scroll bounds. */
/** Every panel with its full rows, for the scrollable detail view. */
const detail_rows = (panels, width, on, now) => [
  ...detail_sections(panels, width, on).flatMap(({ title, lines }) => [
    paint(title, 'unknown', on),
    ...lines.map(line => clip(line, width)),
    ''
  ]),
  ...sign_lines(panels, on)
]

/** Sign-on and publish rows, errors first. */
const sign_lines = (panels, on) => [
  ...error_lines(panels.sign_on, on),
  ...error_lines(panels.publish, on),
  ...sign_on_lines(panels.sign_on),
  ...publish_lines(panels.publish?.rows)
]

/**
 * Every detail section with its full rows; a large dashboard draws each as a
 * box, and smaller terminals page through them.
 * @param {any} panels
 * @param {number} width
 * @param {boolean} on
 */
const detail_sections = (panels, width, on) => {
  const sections = []
  const section = (title, lines) => sections.push({ title, lines })
  const { billing } = panels
  const scope = (billing?.exports ?? []).flatMap(bill => [
    ...wrap(`Export: ${bill.table}`, width),
    `Usage through ${local_time(bill.through)}; queried ${local_time(bill.checked)}`
  ])
  section('BILLING DETAILS', error_lines(billing, on).concat(scope))
  section(
    'CLOUD SERVICES',
    error_lines(panels.services, on).concat(
      service_lines(panels.services, width, on)
    )
  )
  const resources = (panels.resources?.inventories ?? []).flatMap(inventory => [
    ...inventory.instances.map(
      row => `${row.name}  ${row.status}  ${row.machine}  ${inventory.project}`
    ),
    ...inventory.disks.map(
      row =>
        `${row.name}  ${row.size_gb} GB  ${row.attached.length ? row.attached.join(', ') : 'unattached'}`
    )
  ])
  const inventories = panels.resources?.inventories ?? []
  const inventory_summary =
    panels.resources?.status === 'ok'
      ? `Cloud inventory: ${inventories.reduce((sum, item) => sum + item.instances.length, 0)} machines, ${inventories.reduce((sum, item) => sum + item.disks.length, 0)} disks`
      : 'Cloud inventory unavailable'
  section('CLOUD RESOURCE DETAILS', [
    inventory_summary,
    ...error_lines(panels.resources, on),
    ...resources
  ])
  const reports = (panels.halos?.rows ?? []).map(row =>
    paint(
      `${row.name}  ${row.age_s === null || row.age_s === undefined ? 'no dated agent report' : `last agent report ${age(row.age_s)} ago`}`,
      'unknown',
      on
    )
  )
  section(
    'CLOUD AGENT REPORT HISTORY',
    error_lines(panels.halos, on).concat(reports)
  )
  section(
    'LOCAL HALO',
    error_lines(panels.local, on).concat(local_detail_lines(panels.local, on))
  )
  section(
    'MODEL CALLS - today, all people',
    model_lines(panels.model, on, width)
  )
  section(
    'MODEL SPEND - account ledger only',
    error_lines(panels.cost, on).concat(spend_lines(panels.cost?.rows, width))
  )
  section(
    'SYNC',
    error_lines(panels.sync, on).concat(
      sync_lines(panels.sync?.rows, on, width)
    )
  )
  return sections
}

/** The local halo's own detail: where it listens, its seed, and its actors. */
const local_detail_lines = (local, on) => {
  if (local?.status !== 'ok') return ['not read']
  return [
    `${local.url ? new URL(local.url).host : 'not in this checkout'}  ${paint(local.state, local.state, on)}`,
    local.seed ? `seed ${local.seed}` : 'seed unknown',
    local.actors
      ? `${local.actors.running ?? 0} running, ${local.actors.idle ?? 0} idle, ${local.actors.stopped ?? 0} stopped`
      : 'no actors yet'
  ]
}

/** One line per cloud, sync, halo, and cost problem. */
/** The local sync light: its folders read, or one that would not. */
const sync_light = sync => {
  if (sync?.status !== 'ok') return 'unknown'
  return (sync.rows ?? []).some(row => !row.listing) ? 'failed' : 'running'
}

/**
 * The local piece's lights: the halo on this machine, and its sync reads.
 * @param {any} panels
 * @param {boolean} [on]
 */
export const local_light_lines = (panels, on = true) => {
  const local = local_of(panels)
  const lights = [
    ['halo', local ? 'running' : 'failed'],
    ['sync', sync_light(panels.sync)]
  ]
  return [
    lights
      .map(([name, state]) =>
        on ? `${light(state, on)} ${name}` : `${name} ${LIGHT_WORDS[state]}`
      )
      .join('  ')
  ]
}

/** One line per cloud service, naming each one that is not ready. */
const cloud_service_lines = panels => {
  if (panels.services?.status !== 'ok')
    return [{ text: 'cloud service status unavailable', state: 'failed' }]
  const services = panels.services.rows ?? []
  const problems = services.filter(row => !row.found || !row.ready)
  if (!problems.length) return [{ text: `${services.length} services ready` }]
  return problems.map(row => ({
    text: `${row.name}: ${row.found ? 'not ready' : 'missing'}${row.project ? ` in ${row.project}` : ''}`,
    state: 'failed'
  }))
}

/**
 * One status line under its scope, wrapped with the scope's own indent.
 * @param {string} scope
 * @param {string | { text: string, state?: string }} entry
 * @param {number} width
 * @param {boolean} on
 */
const scoped_line = (scope, entry, width, on) => {
  const { text, state } = typeof entry === 'string' ? { text: entry } : entry
  const pad = ' '.repeat(scope.length)
  return wrap(text, width - scope.length).map((part, index) => {
    const line = `${index === 0 ? scope : pad}${part}`
    return state ? paint(line, state, on) : line
  })
}

/** What is wrong, said in two groups: this machine first, the cloud after. */
const status_lines = (panels, width, on) => {
  const local = local_of(panels)
  const at_home = []
  if (panels.local && !local)
    at_home.push({ text: 'halo did not answer - see details', state: 'failed' })
  if (panels.sync?.status === 'failed')
    at_home.push({ text: 'sync read failed - see details', state: 'failed' })
  else
    for (const row of panels.sync?.rows ?? [])
      if (!row.listing)
        at_home.push(
          `cannot read sync folder ${row.folder}: ${row.error ?? 'no reason given'}`
        )
      else if (row.newest)
        at_home.push(
          `newest synced session: ${new Date(row.newest).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
        )
  const status = [...cloud_service_lines(panels)]
  if (panels.cost?.status === 'failed')
    status.push('model cost unavailable - see details')
  if (panels.model?.status === 'failed')
    status.push('model call stats unavailable - see details')
  else if (panels.model?.totals?.errors)
    status.push({
      text: `model: ${panels.model.totals.errors} ${panels.model.totals.errors === 1 ? 'error' : 'errors'} today`,
      state: 'failed'
    })
  if (panels.traffic?.refresh?.state === 'failed')
    status.push({
      text: `site traffic not refreshing: ${panels.traffic.refresh.error}`,
      state: 'failed'
    })
  return [
    ...at_home.flatMap(entry => scoped_line('local: ', entry, width, on)),
    ...status.flatMap(entry => scoped_line('cloud: ', entry, width, on))
  ]
}

export const frame_rows = (
  snapshot,
  width = DEFAULT_WIDTH,
  on = true,
  details = false,
  now = Date.now()
) => {
  const panels = snapshot?.panels ?? {}
  const inner = Math.max(1, width - BOX_SIDES)
  const rows = []
  const section = (title, lines) =>
    rows.push(...tile(title, lines, width, lines.length + 2, on))
  if (details) return detail_rows(panels, inner, on, now)
  section('cloud-billing', billing_lines(panels.billing, inner, on, now))
  const checked = Date.parse(panels.resources?.checked ?? '')
  const resource_age = Number.isFinite(checked)
    ? `  read ${age(Math.max(0, Math.floor((now - checked) / MS_PER_SECOND)))} ago`
    : ''
  section(
    `cloud-machines${resource_age}`,
    resource_lines(panels.resources, inner, on)
  )
  section('status', status_lines(panels, inner, on))
  if (panels.model?.status === 'ok' && panels.model.totals?.calls)
    section(
      'model-calls  today, all people',
      model_lines(panels.model, on, inner)
    )
  const model_cost = panels.cost?.rows ?? []
  if (model_cost.some(row => row.month.cost !== 0))
    section('model-spend  separate from cloud', [
      `today ${usd(model_cost.reduce((sum, row) => sum + row.day.cost, 0))}  month ${usd(model_cost.reduce((sum, row) => sum + row.month.cost, 0))}`
    ])
  return rows
}

/**
 * Billing first, with scrollable sections and a fixed control footer.
 * @param {object} options
 * @param {object | null} [options.snapshot]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.interval_ms]
 * @param {number} [options.now]
 * @param {boolean} [options.on]
 * @param {string | null} [options.message] the last read failure, or null
 * @param {number} [options.offset]
 * @param {boolean} [options.details]
 * @param {boolean} [options.reading] a read is in flight
 */
const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

/**
 * The first screen, before any data: each read as it starts and ends, and
 * how long the start has taken, so a slow start still shows it is working.
 * @param {object} options
 * @param {Map<string, 'reading' | 'done' | 'failed'>} options.steps
 * @param {number} options.elapsed_ms
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {boolean} [options.on]
 */
export const splash = ({
  steps,
  elapsed_ms,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  on = true
}) => {
  const tick = Math.floor(elapsed_ms / SPIN_MS)
  const marks = {
    reading: paint(SPIN[tick % SPIN.length], 'running', on),
    done: paint('✓', 'running', on),
    failed: paint('✗', 'failed', on)
  }
  const seconds = Math.floor(elapsed_ms / MS_PER_SECOND)
  const lines = [
    paint('REALNESS SERVICE WATCH', 'title', on),
    '',
    `starting up  ${seconds}s`,
    '',
    ...(steps.size
      ? [...steps].map(([name, state]) => `${marks[state]} ${name}`)
      : [`${marks.reading} connecting`])
  ]
  const top = Math.max(0, Math.floor((height - lines.length - 2) / 3))
  const left = ' '.repeat(Math.max(0, Math.floor((width - SPLASH_WIDTH) / 2)))
  const body = [
    ...Array(top).fill(''),
    ...lines.map(line => fit(`${left}${line}`, width))
  ]
  while (body.length < height - 1) body.push('')
  return `${[...body.slice(0, height - 1), '^C quit'].join('\n')}\n`
}

export const frame = ({
  snapshot,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  interval_ms = MS_PER_MINUTE,
  now = Date.now(),
  on = true,
  message = /** @type {string | null} */ (null),
  offset = 0,
  details = false,
  reading = false
}) => {
  const large = ['tall', 'wide'].includes(size_class(width, height))
  const paged = details && !large
  const head = `${paint('REALNESS SERVICE WATCH', 'title', on)}  ${paged ? 'details' : 'costs'}  every ${Math.round(interval_ms / MS_PER_SECOND)}s  ${health_verdict(/** @type {any} */ (snapshot)?.panels ?? {}, on)}${message ? `  ${paint(message, 'idle', on)}` : ''}`
  const size = paged ? 'small' : size_class(width, height)
  const capacity = body_capacity(height)
  const rows =
    size === 'small' ? frame_rows(snapshot, width, on, paged, now) : []
  const start = Math.min(offset, Math.max(0, rows.length - capacity))
  const body =
    size === 'small'
      ? rows.slice(start, start + capacity)
      : dashboard({
          panels: /** @type {any} */ (snapshot)?.panels ?? {},
          width,
          height: capacity,
          on,
          now,
          size
        })
  while (body.length < capacity) body.push('')
  const position =
    rows.length > capacity
      ? `rows ${start + 1}-${start + body.length}/${rows.length}  j/k scroll`
      : ''
  const footer =
    `^C quit  r refresh  ${large ? '' : `d ${paged ? 'costs' : 'details'}  `}${interval_keys(interval_ms)}  ${reading ? 'reading  ' : ''}${position}`.trimEnd()
  if (paged) return `${box({ head, footer, body, width, on }).join('\n')}\n`
  return `${[
    fit(head, width),
    ...body,
    fit(paint(footer, 'unknown', on), width)
  ].join('\n')}\n`
}

/**
 * Clay-bordered panel helper bound to the color switch.
 * @param {string} title
 * @param {string[]} lines
 * @param {number} width
 * @param {number} height
 * @param {boolean} on
 */
const tile = (title, lines, width, height, on) =>
  panel_box({
    title,
    lines,
    width,
    height,
    edge: text => paint(text, 'border', on),
    label: text => paint(text, 'title', on)
  })

/**
 * A box for detail that should not compete with health and money: its border
 * and title are dim, its rows keep their own color.
 * @param {{ title: string, lines: string[], height: number }} box
 * @param {number} width
 * @param {boolean} on
 */
const quiet_tile = (box, width, on) =>
  panel_box({
    title: box.title,
    lines: box.lines,
    width,
    height: box.height,
    edge: text => paint(text, 'unknown', on),
    label: text => paint(text, 'unknown', on)
  })

/**
 * A box about this Mac, edged in water so it reads apart from the cloud.
 * @param {{ title: string, lines: string[], height: number }} box
 * @param {number} width
 * @param {boolean} on
 */
const local_tile = (box, width, on) =>
  panel_box({
    title: box.title,
    lines: box.lines,
    width,
    height: box.height,
    edge: text => paint(text, 'local_border', on),
    label: text => paint(text, 'local_title', on)
  })

/** Merged daily cloud cost across billing exports, oldest first. */
const daily_cloud = exports => {
  const days = new Map()
  for (const bill of exports)
    for (const day of bill.daily ?? [])
      days.set(day.date, (days.get(day.date) ?? 0) + day.cost)
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, cost]) => ({ date, cost }))
}

/**
 * Free capacity as a used-share meter with used and total in GB.
 * @param {string} label
 * @param {number | null | undefined} free bytes
 * @param {number | null | undefined} total bytes
 * @param {boolean} on
 */
const usage = (label, free, total, on, bar = true) => {
  if (!total || free === null || free === undefined) return `${label} -`
  const used = Math.max(0, total - free)
  const share = used / total
  let state = 'running'
  if (share > FULL_SHARE) state = 'failed'
  else if (share > WARN_SHARE) state = 'idle'
  return `${label} ${bar ? `${paint(meter(share, HALO_METER), state, on)} ` : ''}${(used / GB).toFixed(used / GB < ONE_DECIMAL_BELOW ? 1 : 0)}/${(total / GB).toFixed(0)}G`
}

/**
 * Halo records with the cloud machines' own state applied: a machine that is
 * running is not parked, whatever its last record said.
 * @param {any} halos
 * @param {any} resources
 */
export const with_machines = (halos, resources) => {
  const rows = halos?.rows ?? []
  if (!rows.length) return halos
  const running = new Set(
    (resources?.inventories ?? []).flatMap(inventory =>
      inventory.instances
        .filter(instance => instance.status === 'RUNNING')
        .map(instance => instance.name)
    )
  )
  return {
    ...halos,
    rows: rows.map(row =>
      running.has(row.name) && row.state !== 'running'
        ? { ...row, state: 'running' }
        : row
    )
  }
}

/**
 * Running, idle, and stopped actors as one stacked bar.
 * @param {{ running?: number, idle?: number, stopped?: number }} actors
 * @param {number} [width]
 * @param {boolean} [on]
 */
export const mix_bar = (actors, width = MIX_CELLS, on = true) => {
  /** @type {[string, number, string][]} */
  const parts = [
    ['running', actors.running ?? 0, '█'],
    ['idle', actors.idle ?? 0, '▓'],
    ['stopped', actors.stopped ?? 0, '·']
  ]
  const total = parts.reduce((sum, [, count]) => sum + count, 0)
  if (!total) return paint('·'.repeat(width), 'unknown', on)
  let left = width
  return parts
    .map(([state, count, glyph], at) => {
      const cells =
        at === parts.length - 1 ? left : Math.round((count / total) * width)
      const taken = Math.max(0, Math.min(left, cells))
      left -= taken
      return count ? paint(glyph.repeat(taken), state, on) : ''
    })
    .join('')
}

/** Two rows per synced halo record: actors and age, then memory and disk. */
export const halo_panel_lines = (halos, on, width = DEFAULT_WIDTH) => {
  if (halos?.status === 'failed') return [paint('unavailable', 'failed', on)]
  const rows = halos?.rows ?? []
  if (!rows.length) return ['no halo records']
  return rows.flatMap(row => {
    const name = paint(row.name, row.state, on)
    const seen =
      row.age_s === null || row.age_s === undefined
        ? 'no report'
        : `${age(row.age_s)} ago`
    const { actors } = row
    const mix = actors ? mix_bar(actors, MIX_CELLS, on) : ''
    const counts = actors
      ? `${actors.running} run ${actors.idle} idle ${actors.stopped} stop`
      : row.state
    return [
      fit_first(
        actors
          ? [
              `${name}  ${counts}  ${seen}`,
              `${name}  ${counts}`,
              `${name} ${seen}`
            ]
          : [`${name}  ${counts}  ${seen}`, `${name} ${seen}`],
        width
      ),
      actors
        ? fit_first(
            [
              `${mix}  ${usage('mem', row.mem_free, row.mem_total, on)}  ${usage('disk', row.volume_free, row.volume_size, on)}`,
              `${usage('mem', row.mem_free, row.mem_total, on)}  ${usage('disk', row.volume_free, row.volume_size, on)}`,
              `${usage('mem', row.mem_free, row.mem_total, on, false)}  ${usage('disk', row.volume_free, row.volume_size, on, false)}`
            ],
            width
          )
        : paint(row.detail ?? '', 'unknown', on)
    ]
  })
}

/** The local halo's reading, when the check reached it. */
const local_of = panels => (panels.local?.status === 'ok' ? panels.local : null)

/**
 * The local halo's own panel: state and address, then actors and its seed.
 * @param {any} local
 * @param {boolean} on
 * @param {number} [width]
 */
export const local_panel_lines = (local, on = true, width = DEFAULT_WIDTH) => {
  if (!local)
    return [
      paint('unavailable', 'failed', on),
      'the local halo did not answer; run npm run local'
    ]
  const host = local.url ? new URL(local.url).host : 'not in this checkout'
  const state = paint('up', 'running', on)
  const actors = local.actors
    ? `${local.actors.running ?? 0} run ${local.actors.idle ?? 0} idle ${local.actors.stopped ?? 0} stop`
    : 'no actors yet'
  return [
    fit_first([`${state}  ${host}`, `${state}`], width),
    fit_first([`${actors}  seed ${local.seed ?? 'unknown'}`, actors], width)
  ]
}

/** One row per local service, so the stack reads as one section. */
export const local_service_lines = (services, on = true) => {
  if (services?.status !== 'ok') return []
  return (services.rows ?? []).map(row => {
    const state = row.state === 'running' ? 'running' : 'sleeping'
    return paint(`${row.name}  ${row.state}`, state, on)
  })
}

/** Month-to-date total extended at the daily average to the month's end. */
const projection = (total, daily) => {
  if (!daily.length) return null
  const [year, month] = daily.at(-1).date.split('-').map(Number)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate() || DAYS_FALLBACK
  const average = daily.reduce((sum, day) => sum + day.cost, 0) / daily.length
  return total + average * Math.max(0, days - daily.length)
}

/** Token counts shortened to k or M. */
const tokens = count => {
  if (count >= MILLION) return `${(count / MILLION).toFixed(1)}M`
  if (count >= THOUSAND) return `${Math.round(count / THOUSAND)}k`
  return String(count ?? 0)
}

const PERCENT = 100
const STALE_TRAFFIC_MS = 86_400_000
const SERVICES = ['sync', 'proxy', 'gate']

/**
 * The halo light: running and reporting, sleeping, quiet, or unknown.
 * @param {any} halos
 */
const halo_light = halos => {
  if (halos?.status === 'failed') return 'unknown'
  const rows = halos?.rows ?? []
  if (!rows.length) return 'unknown'
  if (rows.some(row => row.state === 'quiet')) return 'quiet'
  if (rows.some(row => row.state === 'running' || row.state === 'idle'))
    return 'running'
  return 'sleeping'
}

/**
 * A service light from Cloud Run's Ready condition; reads never wake it.
 * @param {any} services
 * @param {string} name
 */
const service_light = (services, name) => {
  if (services?.status !== 'ok') return 'unknown'
  const row = (services.rows ?? []).find(item => item.name.endsWith(`-${name}`))
  if (!row) return 'unknown'
  return row.found && row.ready ? 'running' : 'failed'
}

const LIGHT_WORDS = {
  running: 'ok',
  sleeping: 'asleep',
  quiet: 'quiet',
  failed: 'down',
  unknown: '?'
}
/** Reads whose failure the head counts; lights already carry the rest. */
const VERDICT_READS = [
  'billing',
  'resources',
  'cost',
  'model',
  'traffic',
  'plans'
]
const VERDICT_WARN = ['idle', 'quiet', 'unknown']

/** One colored light per cloud piece; local pieces light up in their own tile. */
export const health_lights = (panels, on = true, width = DEFAULT_WIDTH) => {
  const lights = [
    ['halo', halo_light(panels.halos)],
    ...SERVICES.map(name => [name, service_light(panels.services, name)])
  ]
  const lit = lights.map(([name, state]) => `${light(state, on)} ${name}`)
  const said = lights.map(
    ([name, state]) => `${light(state, false)} ${name} ${LIGHT_WORDS[state]}`
  )
  const bare = lights.map(([name, state]) => `${name} ${LIGHT_WORDS[state]}`)
  const variants = on
    ? ['   ', '  ', ' '].map(gap => lit.join(gap))
    : [said.join('  '), said.join(' '), bare.join(' ')]
  return [fit_first(variants, width)]
}

/**
 * One line that answers "is everything all right?": down first, then
 * warnings, then all ok.
 * @param {any} panels
 * @param {boolean} [on]
 */
const health_verdict = (panels = {}, on = true) => {
  if (!Object.keys(panels).length) return paint('no data', 'unknown', on)
  const { local } = panels
  const { status: local_status } = local ?? {}
  const lights = [
    halo_light(panels.halos),
    ...SERVICES.map(name => service_light(panels.services, name)),
    ...(local
      ? [local_status === 'ok' ? 'running' : 'failed', sync_light(panels.sync)]
      : [])
  ]
  const failed = VERDICT_READS.filter(name => panels[name]?.status === 'failed')
  const down = lights.filter(state => state === 'failed').length + failed.length
  const warn = lights.filter(state => VERDICT_WARN.includes(state)).length
  if (down) return paint(`${down} down`, 'failed', on)
  if (warn) return paint(`${warn} warn`, 'idle', on)
  return paint('all ok', 'running', on)
}

/**
 * Human page views this week against last week, a daily trend, and how the
 * local archive stands: quiet when Cloud Logging has no newer requests, or
 * not refreshing when the last gcloud read failed.
 * @param {any} traffic
 * @param {number} width
 * @param {boolean} on
 * @param {number} now
 * @param {number} [rows] chart rows
 */
export const traffic_lines = (
  traffic,
  width,
  on = true,
  now = Date.now(),
  rows = TREND_ROWS
) => {
  if (!traffic) return [paint('no archive; npm run traffic', 'unknown', on)]
  if (traffic.status === 'failed')
    return [paint(traffic.error ?? 'unavailable', 'unknown', on)]
  let change = ''
  if (traffic.previous)
    change = `  ${traffic.people >= traffic.previous ? '↑' : '↓'}${Math.abs(Math.round(((traffic.people - traffic.previous) / traffic.previous) * PERCENT))}%`
  const rejected = traffic.refresh?.state === 'failed'
  const reading = traffic.refresh?.state === 'ok'
  const stale = now - Date.parse(traffic.newest ?? '')
  const stale_note =
    stale > STALE_TRAFFIC_MS
      ? `archive ${age(Math.floor(stale / MS_PER_SECOND))} old${reading ? ', still reading' : ''}`
      : ''
  const refresh_note = rejected ? 'not refreshing' : stale_note
  const notes = refresh_note
    ? [paint(refresh_note, rejected ? 'unknown' : 'idle', on)]
    : []
  return [
    fit_first(
      [
        `7d ${traffic.people} people${change}  ${traffic.deeper} went deeper  ${traffic.outside} from other sites`,
        `7d ${traffic.people} people${change}  ${traffic.deeper} went deeper  ${traffic.outside} from other sites`,
        `7d ${traffic.people} people${change}  ${traffic.deeper} deeper  ${traffic.outside} referred`,
        `${traffic.people} people${change}`
      ],
      width
    ),
    ...trend(
      (traffic.daily ?? []).map(day => day.people),
      width,
      rows,
      on
    ),
    ...notes,
    traffic.daily?.length
      ? paint(
          `${traffic.daily[0].date.slice(5)} to ${traffic.daily.at(-1).date.slice(5)}; people per day`,
          'unknown',
          on
        )
      : ''
  ]
}

/**
 * Model spend today and this month with tokens, then the daily trend.
 * @param {any} cost
 * @param {number} width
 * @param {boolean} on
 */
const model_panel_lines = (cost, width, on) => {
  const model_rows = cost?.rows ?? []
  const model_daily = new Map()
  const used_daily = new Map()
  for (const row of model_rows)
    for (const day of row.daily ?? []) {
      model_daily.set(day.date, (model_daily.get(day.date) ?? 0) + day.cost)
      used_daily.set(
        day.date,
        (used_daily.get(day.date) ?? 0) + (day.used ?? 0)
      )
    }
  const model_values = [...model_daily]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, cost]) => cost)
  const today = usd(model_rows.reduce((sum, row) => sum + row.day.cost, 0))
  const month = usd(model_rows.reduce((sum, row) => sum + row.month.cost, 0))
  const total = (span, key) =>
    model_rows.reduce((sum, row) => sum + (row[span][key] ?? 0), 0)
  /** Calls and every token used; an older ledger without calls shows its allowance tokens. */
  const counted = model_rows.some(row => row.month.calls !== undefined)
  const use = (span, unit = ' tok') => {
    if (!counted) return tokens(total(span, 'tokens'))
    const calls = total(span, 'calls')
    return `${calls} call${calls === 1 ? '' : 's'} ${tokens(total(span, 'used'))}${unit}`
  }
  /** Free models cost nothing, so their days chart by tokens used. */
  const chart = model_values.some(value => value !== 0)
    ? model_values
    : [...used_daily].sort(([a], [b]) => a.localeCompare(b)).map(([, n]) => n)
  return cost?.status === 'failed'
    ? [paint('unavailable', 'failed', on)]
    : [
        fit_first(
          [
            `today ${today} ${use('day')}  month ${month} ${use('month')}`,
            `today ${use('day')}  month ${use('month')}`,
            `today ${use('day', '')}  month ${use('month', '')}`,
            `today ${today}  month ${month}`,
            `${today} / ${month}`
          ],
          width
        ),
        ...(total('month', 'calls') > 0 ||
        model_values.some(value => value !== 0)
          ? trend(chart, width, TREND_ROWS, on)
          : [paint('no model use this month', 'unknown', on)])
      ]
}

/**
 * A warning when a disk has no machine, else nothing.
 * @param {{ attached: string[] }[]} disks
 * @param {boolean} on
 */
const unattached_line = (disks, on) => {
  const loose = disks.filter(disk => !disk.attached.length).length
  return loose ? [paint(`${loose} unattached disks`, 'idle', on)] : []
}

/**
 * Each cloud machine once: its halo report when it has one, else its power.
 * @param {any} resources
 * @param {boolean} on
 * @param {any} [halos]
 * @param {number} [width]
 */
const machine_panel = (resources, on, halos = null, width = Infinity) => {
  const reported = halos?.rows ?? []
  const named = new Set(reported.map(row => row.name))
  const inventories =
    resources?.status === 'ok' ? (resources.inventories ?? []) : []
  const instances = inventories.flatMap(item => item.instances)
  const disks = inventories.flatMap(item => item.disks)
  const running = instances.filter(row => row.status === 'RUNNING').length
  const name_width = Math.max(
    NAME_MIN,
    ...instances.map(row => row.name.length)
  )
  const machine_lines =
    resources?.status === 'ok'
      ? [
          ...instances
            .filter(row => !named.has(row.name))
            .map(row => {
              const up = row.status === 'RUNNING'
              return `${row.name.padEnd(name_width)} ${paint(meter(up ? 1 : 0, MACHINE_METER), up ? 'running' : 'sleeping', on)} ${paint(up ? 'running' : 'stopped', up ? 'running' : 'sleeping', on)}`
            }),
          ...(reported.length ? halo_panel_lines(halos, on, width) : []),
          ...unattached_line(disks, on)
        ]
      : [
          paint('unavailable', 'failed', on),
          ...(reported.length ? halo_panel_lines(halos, on, width) : [])
        ]
  return {
    title: instances.length
      ? `cloud-machines  ${running}/${instances.length} running`
      : 'cloud-machines',
    lines: machine_lines
  }
}

/**
 * The width the right column needs to show every line at full length.
 * @param {any} panels
 * @param {boolean} on
 */
const right_natural = (panels, on) =>
  widest([
    ...health_lights(panels, on, Infinity),
    ...machine_panel(panels.resources, on, panels.halos).lines,
    ...local_panel_lines(local_of(panels), on, Infinity),
    ...local_service_lines(panels.local_services, on),
    model_panel_lines(panels.cost, Infinity, on)[0]
  ]) + BOX_SIDES

/**
 * Cloud plus model spend this month against the monthly budget, projected to
 * month end, with paying people and margin. Every reading is exact; the
 * projection says it is one.
 * @param {any} panels
 * @param {number} width
 * @param {boolean} on
 */
export const budget_panel_lines = (panels, width, on) => {
  const exports =
    panels.billing?.status === 'ok' ? (panels.billing.exports ?? []) : []
  const daily = daily_cloud(exports)
  const cloud = exports.reduce((sum, bill) => sum + bill.total, 0)
  const model = (panels.cost?.rows ?? []).reduce(
    (sum, row) => sum + row.month.cost,
    0
  )
  const spent = cloud + model
  const share = spent / BUDGET_USD
  let state = 'running'
  if (share > BUDGET_OVER_SHARE) state = 'failed'
  else if (share > BUDGET_WARN_SHARE) state = 'idle'
  const forecast = projection(spent, daily)
  const by = exports.length
    ? `cloud ${usd(cloud)}  model ${usd(model)}`
    : `model ${usd(model)}  cloud unread`
  const { plans } = panels
  let paying = 'payers unread'
  if (plans && plans.status !== 'failed')
    paying = `${plans.paying} paying${plans.granted ? ` +${plans.granted} granted` : ''}  ${usd(plans.revenue)}/mo${
      forecast === null ? '' : `  margin ${usd(plans.revenue - forecast)}`
    }`
  return [
    fit_first(
      [
        `${usd(spent)} of ${usd(BUDGET_USD)}${forecast === null ? '' : `  → ${usd(forecast)}`}  ${Math.round(share * PERCENT)}% used`,
        `${usd(spent)} / ${usd(BUDGET_USD)}${forecast === null ? '' : ` → ${usd(forecast)}`}  ${Math.round(share * PERCENT)}%`
      ],
      width
    ),
    `${paint(meter(share, Math.max(METER_MIN, Math.min(METER_MAX, width - 2))), state, on)} ${by}`,
    paying
  ]
}

/**
 * One row per day, newest first, with a bar scaled to the largest day shown.
 * @param {{ date: string, value: number }[]} days oldest first
 * @param {(value: number) => string} label
 * @param {number} width
 * @param {boolean} on
 */
const day_bars = (days, label, width, on, count = DAILY_ROWS) => {
  const recent = days.slice(-count).toReversed()
  const peak = Math.max(0, ...recent.map(day => day.value))
  const cells = Math.max(METER_MIN, Math.min(METER_MAX, width - METER_LABEL))
  return recent.map(
    day =>
      `${day.date.slice(5)} ${paint(meter(peak ? Math.max(0, day.value) / peak : 0, cells), 'running', on)} ${label(day.value)}`
  )
}

const service_rows = (services, inner) =>
  services
    .filter(row => !SERVICES.some(name => row.name.endsWith(`-${name}`)))
    .flatMap(row =>
      wrap(`${row.name}  ${service_state(row, 'missing')}`, inner)
    )

/**
 * Every dashboard box by name. Each takes the width inside its border and
 * returns its title and rows, or null when it has nothing to show. A large
 * terminal gets the detail rows inside the box that owns them; a medium
 * one gets a single detail row per box.
 * @param {any} panels
 * @param {boolean} on
 * @param {number} now
 * @param {number} tier detail rows each box may add
 */
const box_makers = (panels, on, now, tier) => {
  const { billing } = panels
  const exports = billing?.status === 'ok' ? (billing.exports ?? []) : []
  const daily = daily_cloud(exports)
  const total = exports.reduce((sum, bill) => sum + bill.total, 0)
  const forecast = projection(total, daily)
  const cloud = with_machines(panels.halos, panels.resources)
  const visits = panels.traffic?.daily ?? []
  const cost_days = daily.map(day => ({ date: day.date, value: day.cost }))
  const visit_days = visits.map(day => ({
    date: day.date,
    value: day.people
  }))
  const days_box = (title, rows, label, count) =>
    rows.length
      ? {
          title,
          lines: day_bars(rows, label, count, on),
          grow: extra => day_bars(rows, label, count, on, DAILY_ROWS + extra),
          max: Math.min(rows.length, DAILY_MAX) + 2
        }
      : null
  return {
    'cloud-spend': inner => {
      const errors = error_lines(billing, on)
      if (!exports.length)
        return {
          title: 'cloud-spend',
          lines: [...errors, ...billing_lines(billing, inner, on, now)]
        }
      const chart = extra => [
        ...spend_numbers(daily),
        ...spend_line(daily, inner, on, GRAPH_ROWS + extra)
      ]
      return {
        title: `cloud-spend  month ${usd(total)}${forecast === null ? '' : `  → ${usd(forecast)}`}`,
        lines: [...errors, ...chart(0)],
        grow: chart,
        max: SPEND_MAX
      }
    },
    budget: inner => ({
      title: 'budget',
      lines: budget_panel_lines(panels, inner, on)
    }),
    'site-traffic': inner => {
      const drawn = rows => traffic_lines(panels.traffic, inner, on, now, rows)
      const box = { title: 'site-traffic  homepage', lines: drawn(TREND_ROWS) }
      if (!visits.length) return box
      return {
        ...box,
        grow: extra => drawn(TREND_ROWS + extra),
        max: box.lines.length + TREND_MAX - TREND_ROWS + BOX_BORDERS
      }
    },
    'largest-costs': inner => {
      if (!exports.length) return null
      const rows = exports.flatMap(bill => bill.rows)
      const bars = lines => cost_bars(rows, inner, lines, on)
      const services = new Set(rows.map(row => row.service)).size
      return {
        title: 'largest-costs',
        lines: bars(COST_ROWS),
        grow: extra => bars(COST_ROWS + extra),
        max: Math.min(services, COST_MAX) + BOX_BORDERS
      }
    },
    'daily-cost': inner => days_box('daily-cost', cost_days, usd, inner),
    'daily-traffic': inner =>
      days_box(
        'daily-traffic',
        visit_days,
        people => `${people} people`,
        inner
      ),
    local: inner =>
      panels.local
        ? {
            title: 'local',
            lines: [
              ...local_light_lines(panels, on),
              ...local_panel_lines(local_of(panels), on, inner),
              ...local_service_lines(panels.local_services, on)
            ]
          }
        : null,
    'cloud-health': inner => ({
      title: 'cloud-health',
      lines: [
        ...health_lights({ ...panels, halos: cloud }, on, inner),
        ...service_rows(panels.services?.rows ?? [], inner).slice(0, tier)
      ]
    }),
    'cloud-machines': inner =>
      machine_panel(panels.resources, on, cloud, inner),
    model: inner => {
      const model_box = limit => {
        const calls = panels.model?.totals?.calls
        const call_rows = calls
          ? [
              paint(
                fit_first(model_summary_rows(panels.model, 'calls '), inner),
                panels.model.totals.errors ? 'failed' : 'running',
                on
              )
            ]
          : []
        const detail =
          tier && panels.model
            ? model_lines(panels.model, on, inner, limit).slice(1)
            : []
        return [
          ...model_panel_lines(panels.cost, inner, on),
          ...call_rows,
          ...detail
        ]
      }
      const box = {
        title: 'model',
        lines: model_box(Math.min(tier, MODEL_ROWS))
      }
      if (tier !== Infinity) return box
      return {
        ...box,
        grow: extra => model_box(MODEL_ROWS + extra),
        max: model_box(MODEL_MAX).length + BOX_BORDERS
      }
    },
    status: inner => ({
      title: 'status',
      lines: status_lines(panels, inner, on)
    }),
    sync: () => {
      if (!panels.sync) return null
      const [status, ...detail] = sync_pass_lines(
        panels.sync.passes ?? [],
        on,
        now
      )
      return {
        title: 'sync',
        lines: [
          ...error_lines(panels.sync, on),
          status,
          ...(tier === Infinity ? detail : [])
        ]
      }
    },
    publish: () =>
      panels.publish
        ? {
            title: 'publish',
            lines: error_lines(panels.publish, on).concat(
              publish_lines(panels.publish.rows)
            )
          }
        : null,
    'sign-on': () =>
      panels.sign_on
        ? {
            title: 'sign-on',
            lines: error_lines(panels.sign_on, on).concat(
              sign_on_lines(panels.sign_on)
            )
          }
        : null,
    key: inner => ({ title: 'key', lines: key_lines(inner, on) })
  }
}

/** Which box gets room first when a column cannot hold them all. */
const PRIORITY = [
  'cloud-health',
  'cloud-spend',
  'budget',
  'status',
  'model',
  'cloud-machines',
  'site-traffic',
  'sync',
  'local',
  'largest-costs',
  'daily-cost',
  'daily-traffic',
  'publish',
  'sign-on',
  'key'
]
const MONEY = ['budget', 'site-traffic', 'largest-costs']
const DAYS = ['daily-cost', 'daily-traffic']
const MACHINES = ['cloud-health', 'status', 'cloud-machines']
/** Detail boxes: dim, so health and money read first. */
const QUIET = new Set([
  'daily-cost',
  'daily-traffic',
  'sync',
  'publish',
  'sign-on'
])
const SERVICE = ['sync', 'local', 'publish', 'sign-on']
/** Boxes about this Mac rather than the cloud. */
const LOCAL = new Set(['local', 'sync', 'sign-on'])

/**
 * The dashboard body for a medium, tall, or wide terminal.
 * @param {object} options
 * @param {any} options.panels
 * @param {number} options.width
 * @param {number} options.height rows between the head and the controls
 * @param {boolean} options.on
 * @param {number} options.now
 * @param {'medium' | 'tall' | 'wide'} options.size
 */
const dashboard = ({ panels, width, height, on, now, size }) => {
  const tier = size === 'medium' ? MEDIUM_TIER : Infinity
  const makers = box_makers(panels, on, now, tier)
  const pick = (names, wide) =>
    names.flatMap(name => {
      const box = makers[name](wide - BOX_SIDES)
      return box ? [{ name, ...box }] : []
    })
  const column = (boxes, wide, rows) => {
    const drawn = stack(boxes, rows, PRIORITY).flatMap(box => {
      if (LOCAL.has(box.name)) return local_tile(box, wide, on)
      if (QUIET.has(box.name)) return quiet_tile(box, wide, on)
      return tile(box.title, box.lines, wide, box.height, on)
    })
    while (drawn.length < rows) drawn.push(' '.repeat(wide))
    return drawn
  }
  const side = Math.max(
    RIGHT_MIN,
    Math.min(Math.floor(width * RIGHT_MAX_SHARE), right_natural(panels, on))
  )
  if (size === 'wide') {
    const right = Math.min(side, Math.floor(width / WIDE_COLUMNS))
    const first = Math.ceil((width - right) / 2)
    const middle = width - right - first
    return side_by_side([
      column(
        pick(['cloud-spend', 'budget', 'largest-costs', 'daily-cost'], first),
        first,
        height
      ),
      column(
        pick(['site-traffic', 'daily-traffic', 'model', ...SERVICE], middle),
        middle,
        height
      ),
      column(pick([...MACHINES, 'key'], right), right, height)
    ])
  }
  const left = width - side
  const right_names = [...MACHINES, 'model', 'publish', 'sign-on', 'key']
  if (size === 'tall') {
    const [spend] = pick(['cloud-spend'], width)
    const natural = spend.lines.length + 2
    const top = spend.grow ? Math.min(SPEND_MAX, height) : natural
    return [
      ...column([{ ...spend, max: top }], width, top),
      ...side_by_side([
        column(
          pick([...MONEY, ...DAYS, 'sync', 'local'], left),
          left,
          height - top
        ),
        column(pick(right_names, side), side, height - top)
      ])
    ]
  }
  return side_by_side([
    column(
      pick(['cloud-spend', ...MONEY, ...DAYS, 'sync', 'local'], left),
      left,
      height
    ),
    column(pick(right_names, side), side, height)
  ])
}

/** Rows left for content once the top and bottom borders are drawn. */
export const body_capacity = height => Math.max(0, height - 2)

/**
 * Rounded border in the brand border color; the head sits in the top edge,
 * the footer in the bottom edge, and every body row is padded to the edge.
 * @param {object} options
 * @param {string} options.head
 * @param {string} options.footer
 * @param {string[]} options.body
 * @param {number} options.width
 * @param {boolean} options.on
 */
const box = ({ head, footer, body, width, on }) => {
  const inner = Math.max(1, width - BOX_SIDES)
  const line = text => paint(text, 'border', on)
  const edge = (left, label, right, colored = label) => {
    const room = Math.max(0, width - 5)
    const shown = width_of(label) > room ? fit(label, room) : colored
    const rest = Math.max(0, width - width_of(shown) - 5)
    return `${line(`${left}─ `)}${shown}${line(` ${'─'.repeat(rest)}${right}`)}`
  }
  return [
    edge('╭', strip_vt(head), '╮', head),
    ...body.map(row => {
      const text = clip(row, inner)
      return `${line('│')} ${text}${' '.repeat(Math.max(0, inner - width_of(text)))} ${line('│')}`
    }),
    edge('╰', footer, '╯', paint(footer, 'unknown', on))
  ]
}

/** Reads one keypress without echoing it; resolves null on any other input. */
/**
 * The next key, or 'abort' when `signal` fires first.
 * @param {NodeJS.ReadStream & { fd: 0 }} [input]
 * @param {AbortSignal | null} [signal]
 */
export const read_key = (input = process.stdin, signal = null) => {
  if (signal?.aborted) return null
  if (input.setRawMode) input.setRawMode(true)
  input.resume()
  return new Promise(resolve => {
    const done = value => {
      input.off('data', on_data)
      signal?.removeEventListener('abort', on_abort)
      resolve(value)
    }
    const on_data = chunk => done(chunk.toString('utf8'))
    const on_abort = () => done(null)
    input.on('data', on_data)
    signal?.addEventListener('abort', on_abort, { once: true })
  })
}

/** How long `key` should hold the next redraw, or null to keep the interval. */
/** The interval keys, the active one marked with a star. */
const interval_keys = interval_ms =>
  INTERVALS.map(([key, label, ms]) =>
    ms === interval_ms ? `${key} ${label}*` : `${key} ${label}`
  ).join('  ')

export const interval_for = (key, current_ms) => {
  if (key === 'u') return FAST_MS
  if (key === 'm') return MS_PER_MINUTE
  if (key === 'h') return SLOW_MS
  return current_ms
}

export const people_lines = (panels, width = DEFAULT_WIDTH, on = true) => {
  const halos = panels.halos?.rows ?? []
  const running = halos.filter(h => h.state === 'running').length
  const last_report = halos.length
    ? Math.min(...halos.map(h => h.age_s ?? Infinity))
    : null
  const cost = panels.cost?.rows ?? []
  const today = cost.reduce((s, r) => s + (r.day?.cost ?? 0), 0)
  const people = running || 1
  return [
    pack(
      [
        `Active ${running}/${halos.length}`,
        last_report !== null && Number.isFinite(last_report)
          ? `${age(Math.max(0, Math.floor(last_report)))} ago`
          : 'no report',
        `today $${today.toFixed(2)} / ${running ? `person ${usd(today / people)}` : 'no people'}`
      ],
      width,
      '  '
    ),
    ...halos.map(
      row =>
        `${row.name}  ${row.actors ? `${row.actors.running} run` : '?'}  ${row.age_s === null ? 'no report' : `${age(row.age_s)} ago`}`
    )
  ].flat()
}
