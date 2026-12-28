import { onMounted as mounted, onUnmounted as unmounted } from 'vue'

const WINDOW_MS = 1000
const DROP_FACTOR = 1.5
export const STRIP_SECONDS = 30
const SCREEN_RATES = '30 50 60 75 90 100 120 144 165 240'.split(' ').map(Number)
const FPS_ACCEPTABLE = 24
const FPS_LOW = 12

/**
 * @param {number} fps
 * @returns {'good' | 'warning' | 'low'}
 */
export const fps_level = fps => {
  if (fps >= FPS_ACCEPTABLE) return 'good'
  if (fps >= FPS_LOW) return 'warning'
  return 'low'
}

/**
 * The common screen rate nearest a measured one.
 * @param {number} measured frames a second
 * @returns {number}
 */
export const screen_rate = measured =>
  SCREEN_RATES.reduce((near, rate) =>
    Math.abs(rate - measured) < Math.abs(near - measured) ? rate : near
  )

/**
 * Frame numbers for one window of frame intervals.
 * @param {number[]} intervals milliseconds between frames
 * @returns {{ fps: number, dropped: number, worst: number, refresh: number }}
 */
export const frame_stats = intervals => {
  if (!intervals.length) return { fps: 0, dropped: 0, worst: 0, refresh: 0 }
  const total = intervals.reduce((sum, ms) => sum + ms, 0)
  const sorted = [...intervals].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return {
    fps: (intervals.length * WINDOW_MS) / total,
    dropped: intervals.filter(ms => ms > median * DROP_FACTOR).length,
    worst: sorted.at(-1) ?? 0,
    refresh: screen_rate(WINDOW_MS / median)
  }
}

/**
 * The script a long animation frame report blames, by short name.
 * @param {any} entry a `long-animation-frame` performance entry
 * @returns {{ name: string, ms: number }}
 */
export const blame = entry => {
  const [script] = [...(entry.scripts ?? [])].sort(
    (a, b) => b.duration - a.duration
  )
  const source = script?.sourceURL || script?.invoker || 'rendering'
  const name = String(source)
    .replace(/\?.*$/, '')
    .replace(/^.*\//, '')
    .replace(/\.[a-z]+$/, '')
  return { name, ms: Math.round(entry.duration) }
}

/**
 * @typedef {object} Second
 * @property {number} fps
 * @property {number} dropped
 * @property {number} worst
 * @property {number} refresh the frame rate the screen allows
 * @property {{ name: string, ms: number } | null} cause
 */

/**
 * @typedef {object} Meter
 * @property {Second[]} seconds the last thirty seconds, oldest first
 * @property {number} top the screen's top frame rate over these seconds
 */

/**
 * Counts frames and calls `on_second` once a second. Each frame only stores
 * its time; nothing here touches Vue or the page.
 * @param {(meter: Meter) => void} on_second
 */
export const use_frame_meter = on_second => {
  /** @type {Meter} */
  const meter = { seconds: [], top: 0 }
  /** @type {number[]} */
  let intervals = []
  /** @type {{ name: string, ms: number } | null} */
  let cause = null
  let last = 0
  let window_start = 0
  let frame_id = 0
  /** @type {PerformanceObserver | null} */
  let observer = null

  const tick = (/** @type {number} */ now) => {
    if (last) intervals.push(now - last)
    last = now
    window_start ||= now
    if (now - window_start >= WINDOW_MS) {
      const { fps, dropped, worst, refresh } = frame_stats(intervals)
      meter.seconds.push({
        fps,
        dropped,
        worst,
        refresh,
        cause: dropped ? cause : null
      })
      if (meter.seconds.length > STRIP_SECONDS) meter.seconds.shift()
      meter.top = Math.max(...meter.seconds.map(second => second.refresh))
      intervals = []
      cause = null
      window_start = now
      on_second(meter)
    }
    frame_id = requestAnimationFrame(tick)
  }

  mounted(() => {
    frame_id = requestAnimationFrame(tick)
    if (
      !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')
    )
      return
    observer = new PerformanceObserver(list => {
      const entry = list.getEntries().at(-1)
      if (entry) cause = blame(entry)
    })
    observer.observe({ type: 'long-animation-frame', buffered: false })
  })

  unmounted(() => {
    cancelAnimationFrame(frame_id)
    observer?.disconnect()
  })

  return meter
}
