import { logger } from './log.js'
import { MS_PER_MINUTE } from '#root/lib/units.js'
import {
  intent_now,
  lifecycle_html,
  lifecycle_key
} from '#root/src/sync/halo-lifecycle.js'
import { LOOP } from '#root/lib/loop-states.js'
import { HALO_INTENT } from '#root/src/sync/halo-lifecycle.js'

/** What one parking pass decided. */
export const PARK = Object.freeze({
  parking: 'parking',
  busy: 'busy',
  idle: 'idle',
  blocked: 'blocked',
  parked: 'parked'
})

const LOG = logger('parking')

export const PARK_AFTER_MS = 13 * MS_PER_MINUTE

/**
 * Why the halo must stay up, as short phrases; empty means idle. Pure.
 * @param {{ actors: number, kinds: Record<string, number> }} activity
 * @param {{ loops_running: number, apps_running: number, held?: boolean }} counts
 */
export const park_blockers = (
  activity,
  { loops_running, apps_running, held = false }
) => [
  ...(held ? ['operator hold'] : []),
  ...Object.entries(activity.kinds).map(([kind, n]) => `${n} ${kind}`),
  ...(loops_running ? [`${loops_running} loop`] : []),
  ...(apps_running ? [`${apps_running} app`] : [])
]

/**
 * Parks the halo after thirteen idle minutes: stopping, sync and stop every actor,
 * parked, then power off. A blocked pass reopens and records running.
 */
export class Parker {
  /**
   * @param {object} options
   * @param {Pick<import('./actors.js').HaloStore, 'activity' | 'park' | 'reopen'>} options.store
   * @param {{ all: () => { status: string }[] } | null} [options.loops]
   * @param {() => Promise<number>} [options.apps_running]
   * @param {() => boolean} [options.held] an operator hold, such as /run/realness-hold
   * @param {{ put: (key: string, body: string) => Promise<unknown> } | null} options.mirror
   * @param {string} options.halo
   * @param {() => Promise<unknown>} options.poweroff
   * @param {() => unknown} [options.notify] tells connected clients before actors stop
   * @param {() => number} [options.now]
   * @param {number} [options.after_ms]
   */
  constructor({
    store,
    loops = null,
    apps_running = () => Promise.resolve(0),
    held = () => false,
    mirror,
    halo,
    poweroff,
    notify = () => {},
    now = Date.now,
    after_ms = PARK_AFTER_MS
  }) {
    this.store = store
    this.loops = loops
    this.apps_running = apps_running
    this.held = held
    this.mirror = mirror
    this.halo = halo
    this.poweroff = poweroff
    this.notify = notify
    this.now = now
    this.after_ms = after_ms
    /** @type {number | null} */
    this.idle_since = null
    this.parking = false
  }

  async blockers() {
    return park_blockers(this.store.activity(), {
      loops_running: (this.loops?.all() ?? []).filter(
        loop => loop.status === LOOP.states.running
      ).length,
      apps_running: await this.apps_running(),
      held: this.held()
    })
  }

  async #intent(intent) {
    await this.mirror?.put(
      lifecycle_key(this.halo),
      lifecycle_html(intent_now(intent, { now: this.now(), by: this.halo }))
    )
  }

  /** One pass. Returns what it decided, for logs and tests. */
  async check() {
    if (this.parking) return { state: PARK.parking }
    const blockers = await this.blockers()
    if (blockers.length) {
      this.idle_since = null
      return { state: PARK.busy, blockers }
    }
    this.idle_since ??= this.now()
    if (this.now() - (this.idle_since ?? 0) < this.after_ms)
      return { state: PARK.idle }

    this.parking = true
    try {
      await this.#intent(HALO_INTENT.states.stopping)
      await this.notify()
      const parked = await this.store.park()
      const late = await this.blockers()
      if (!parked.ok || late.length) {
        const reason = parked.ok
          ? `work arrived: ${late.join(', ')}`
          : parked.reason
        this.store.reopen()
        await this.#intent(HALO_INTENT.states.running)
        LOG.warn(`parking stopped: ${reason}`)
        return { state: PARK.blocked, reason }
      }
      await this.#intent(HALO_INTENT.states.parked)
      LOG.info('parked; powering off')
      await this.poweroff()
      return { state: PARK.parked }
    } catch (error) {
      this.store.reopen()
      LOG.warn(`parking failed: ${error.message}`)
      await this.#intent(HALO_INTENT.states.running).catch(() => {})
      return { state: PARK.blocked, reason: error.message }
    } finally {
      this.parking = false
      this.idle_since = null
    }
  }
}
