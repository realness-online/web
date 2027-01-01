import { setTimeout as delay } from 'node:timers/promises'
import { health_snapshot } from './watch-health.js'
import {
  color_enabled,
  body_capacity,
  frame,
  frame_rows,
  interval_for,
  read_key,
  splash
} from './watch-terminal.js'
import { MS_PER_MINUTE } from '#root/lib/units.js'
/* eslint-disable no-await-in-loop -- the watch loop draws one frame, then waits for a key */

const QUIET_MS = 2 * MS_PER_MINUTE
const DEFAULT_COLUMNS = 100
const DEFAULT_ROWS = 30
const SCROLL_STEP = 5

const DEFAULT_INTERVAL_MS = 60_000
const TICK_MS = 100
export const SCREEN_ENTER = '\x1b[?1049h\x1b[?25l'
export const SCREEN_LEAVE = '\x1b[?25h\x1b[?1049l'

/**
 * Overwrite the previous frame from the top-left. Each line is erased before
 * it is written, because erasing after a full-width row clears its last cell.
 * The last row gets no newline, so a full-height frame never scrolls.
 * @param {string} text
 */
export const in_place = text =>
  `\x1b[H${text
    .replace(/\n$/, '')
    .split('\n')
    .map(line => `\x1b[2K${line}`)
    .join('\n')}\x1b[J`

/**
 * Redraw on terminal resize; returns the function that stops listening.
 * @param {{ on?: Function, off?: Function }} stdout
 * @param {() => void} draw
 */
const on_resize = (stdout, draw) => {
  stdout.on?.('resize', draw)
  return () => stdout.off?.('resize', draw)
}

/** @returns {'quit' | 'abort' | null} */
const key_action = key => {
  if (key === '\u0003' || key === 'q') return 'quit'
  if (key === 'abort') return 'abort'
  return null
}

/**
 * Draw frames until `signal` aborts. `read` defaults to a health snapshot;
 * tests pass their own, so no service is contacted.
 * @param {object} [options]
 * @param {(() => Promise<object>) | null} [options.read]
 * @param {object} [options.store]
 * @param {string | null} [options.token]
 * @param {{ spent: (phone: string) => Promise<import('#root/src/command/watch-health.js').Spend> } | null} [options.ledger]
 * @param {string[]} [options.named]
 * @param {object} [options.records]
 * @param {() => Promise<Record<string, string>[]>} [options.passes]
 * @param {string | null} [options.service]
 * @param {{ billing: () => Promise<object>, services: () => Promise<object>, resources?: () => Promise<object> } | null} [options.cloud]
 * @param {number} [options.quiet_ms]
 * @param {number} [options.interval_ms]
 * @param {number} [options.tick_ms] how often the start screen redraws
 * @param {NodeJS.WriteStream & { fd: 1 }} [options.stdout]
 * @param {NodeJS.ReadStream & { fd: 0 }} [options.stdin]
 * @param {AbortSignal | null} [options.signal]
 * @param {() => Date} [options.now]
 * @param {boolean} [options.clear]
 */
export const watch = async ({
  read,
  store,
  token = null,
  ledger,
  named = [],
  records = {},
  passes,
  service = null,
  cloud = null,
  quiet_ms = QUIET_MS,
  tick_ms = TICK_MS,
  interval_ms = DEFAULT_INTERVAL_MS,
  stdout = process.stdout,
  stdin = process.stdin,
  signal = null,
  now = () => new Date(),
  clear = true
} = {}) => {
  const on = color_enabled(process.env, stdout)
  /** @type {Map<string, 'reading' | 'done' | 'failed'>} */
  const steps = new Map()
  const started = Date.now()
  /** @param {string} name @param {'reading' | 'done' | 'failed'} state */
  const on_step = (name, state) => {
    steps.set(name, state)
    if (!snapshot) draw()
  }
  const read_snapshot =
    read ??
    (() => {
      if (!store || !ledger)
        throw new Error('watch needs a store and a ledger, or its own read')
      return health_snapshot({
        store,
        token,
        ledger,
        named,
        records,
        passes,
        service,
        cloud,
        quiet_ms,
        on_step
      })
    })
  let interval = interval_ms
  /** @type {object | null} */
  let snapshot = null
  /** @type {string | null} */
  let message = null
  let offset = 0
  let details = false
  let reading = false

  const draw = () => {
    const columns = stdout.columns ?? DEFAULT_COLUMNS
    const rows = stdout.rows ?? DEFAULT_ROWS
    if (!snapshot && !message) {
      const text = splash({
        steps,
        elapsed_ms: Date.now() - started,
        width: columns,
        height: rows,
        on
      })
      stdout.write(clear ? in_place(text) : text)
      return
    }
    offset = Math.min(
      offset,
      Math.max(
        0,
        frame_rows(snapshot, columns, on, details).length - body_capacity(rows)
      )
    )
    const text = frame({
      snapshot,
      width: columns,
      height: rows,
      interval_ms: interval,
      now: Date.now(),
      on,
      message,
      offset,
      details,
      reading
    })
    stdout.write(clear ? in_place(text) : text)
  }
  if (clear) stdout.write(SCREEN_ENTER)
  const stop_resize = on_resize(stdout, draw)

  const once = async () => {
    reading = true
    draw()
    try {
      snapshot = await read_snapshot()
      message = null
    } catch (error) {
      message = `read failed: ${error.message}`
    }
    reading = false
    draw()
  }

  /**
   * Moves through the frame for a view key.
   * @param {string | null} key
   * @returns {boolean} whether the key was a view key
   */
  const view_key = key => {
    if (key === 'd') {
      details = !details
      offset = 0
    } else if (key === 'j' || key === 'k')
      offset = Math.max(0, offset + (key === 'j' ? SCROLL_STEP : -SCROLL_STEP))
    else return false
    draw()
    return true
  }

  const ticker = setInterval(() => !snapshot && draw(), tick_ms)
  await once().finally(() => clearInterval(ticker))
  while (!signal?.aborted) {
    const waiting = new AbortController()
    const combined = signal
      ? AbortSignal.any([signal, waiting.signal])
      : waiting.signal
    const key = await Promise.race([
      read_key(stdin, combined),
      delay(interval, null, { signal: combined }).catch(error => {
        if (error.name === 'AbortError') return 'abort'
        throw error
      })
    ]).finally(() => waiting.abort())
    const action = key_action(key)
    if (signal?.aborted || action) break
    if (view_key(key)) continue
    if (key !== null)
      interval = interval_for(key.trim().toLowerCase(), interval)
    await once()
  }
  stop_resize()
  if (stdin.setRawMode) stdin.setRawMode(false)
  stdin.pause?.()
  if (clear) stdout.write(SCREEN_LEAVE)
  return snapshot
}
