import { ref } from 'vue'
import { start_actor, wake_halo } from '@/utils/gate'
import { readable_error } from '@/utils/chat'

const NOT_FOUND = 404
const UNAVAILABLE = 503
const RETRY_MS = 5000

/** Resolves after `ms`, or rejects when `signal` aborts. */
const pause = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new DOMException('Startup cancelled', 'AbortError'))
      },
      { once: true }
    )
  })

/**
 * One startup observer per pane; Retry rejoins a live job, never fabricates stages.
 * @param {import('vue').Ref<any>} user
 * @param {{set_working?: (active: boolean) => void, on_event?: (event: any) => void}} [options]
 */
export const use_actor_startup = (
  user,
  { set_working = () => {}, on_event = () => {} } = {}
) => {
  const actor = ref(/** @type {string | null} */ (null))
  const startup_id = ref(/** @type {string | null} */ (null))
  const progress = ref(/** @type {any} */ (null))
  const finding = ref(false)
  const problem = ref('')
  const sleeping = ref(false)
  /** @type {AbortController | null} */
  let controller = null
  /** @type {Promise<any> | null} */
  let pending = null
  let stopped = false
  let completed = false

  /** The person typed while sleeping: wake the halo, then prepare as usual. */
  const wake = async () => {
    sleeping.value = false
    await wake_halo(user.value)
    return prepare()
  }

  /** @param {string} [asked] */
  const prepare = asked => {
    let target = asked
    if (stopped)
      return Promise.reject(new DOMException('Startup cancelled', 'AbortError'))
    if (pending) return pending
    if (completed) {
      startup_id.value = null
      progress.value = null
      completed = false
    }
    const observing = new AbortController()
    controller = observing
    finding.value = true
    problem.value = ''
    set_working(true)
    let failed = false
    const on_progress = event => {
      if (stopped || controller !== observing) return
      on_event(event)
      if (event.source === 'gate') {
        progress.value = event
        return
      }
      startup_id.value = event.startup_id
      if (event.type === 'startup') progress.value = null
      if (event.type === 'startup-stage')
        progress.value = { ...event, source: 'halo' }
      if (event.type === 'error') failed = true
    }
    const ask = () =>
      start_actor(user.value, {
        actor: target,
        startup_id: startup_id.value ?? undefined,
        signal: observing.signal,
        on_progress
      })
    /** While Realness is not answering yet, say why and ask again. */
    const request = async () => {
      /* eslint-disable no-await-in-loop -- each try waits for the last to fail */
      for (;;)
        try {
          const ready = await ask()
          problem.value = ''
          return ready
        } catch (error) {
          if (error.sleeping) {
            sleeping.value = true
            throw error
          }
          if (error.status !== UNAVAILABLE || observing.signal.aborted)
            throw error
          progress.value = {
            source: 'gate',
            stage: 'starting_halo',
            state: 'starting',
            elapsed_ms: progress.value?.elapsed_ms ?? 0
          }
          await pause(RETRY_MS, observing.signal)
        }
      /* eslint-enable no-await-in-loop */
    }
    pending = (async () => {
      try {
        let ready
        try {
          ready = await request()
        } catch (error) {
          const gone = Boolean(target) && target === actor.value
          if (
            error.status !== NOT_FOUND ||
            !(startup_id.value || gone) ||
            observing.signal.aborted
          )
            throw error
          if (gone) target = undefined
          startup_id.value = null
          progress.value = null
          ready = await request()
        }
        if (stopped || observing.signal.aborted)
          throw new DOMException('Startup cancelled', 'AbortError')
        completed = true
        actor.value = ready.id
        startup_id.value = ready.startup_id
        return ready
      } catch (error) {
        if (!stopped && !observing.signal.aborted && !error.sleeping) {
          problem.value = readable_error(error.message)
          if (failed) startup_id.value = null
        }
        throw error
      } finally {
        if (controller === observing) {
          controller = null
          pending = null
          finding.value = false
          set_working(false)
        }
      }
    })()
    return pending
  }

  return {
    actor,
    startup_id,
    progress,
    finding,
    problem,
    sleeping,
    prepare,
    wake,
    stop() {
      stopped = true
      controller?.abort()
      controller = null
      if (finding.value) set_working(false)
      finding.value = false
    }
  }
}
