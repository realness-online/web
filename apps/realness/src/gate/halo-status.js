import {
  mkdirSync as mkdir_sync,
  readFileSync as read_file_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { dirname } from 'node:path'
import { machine } from '#root/lib/machine.js'
import { out_path } from '#root/src/settings/output.js'

/** The steps `realness local halo up` records; parked comes from the sync lifecycle. */
export const HALO_STEP = machine({
  starting: ['up', 'failed', 'stopped'],
  up: ['starting', 'failed', 'stopped'],
  failed: ['starting', 'stopped'],
  stopped: ['starting', 'up']
})

/** Where `realness local halo up` says what it is doing, for the gate to repeat. */
const halo_status_path = () => out_path('local', 'halo-status.json')

/**
 * Record the local halo's current step.
 * @param {keyof typeof HALO_STEP.states} state
 * @param {string} [doing]
 */
export const write_halo_status = (state, doing = '') => {
  if (!HALO_STEP.is(state)) throw new Error(`unknown halo step ${state}`)
  const path = halo_status_path()
  mkdir_sync(dirname(path), { recursive: true })
  write_file_sync(
    path,
    `${JSON.stringify({ state, doing, since: new Date().toISOString() })}\n`
  )
}

/** The recorded step, or null when nothing has been recorded. */
const read_halo_status = () => {
  try {
    return JSON.parse(read_file_sync(halo_status_path(), 'utf8'))
  } catch {
    return null
  }
}

const clock = iso =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * What a person should read while the halo does not answer.
 * @param {{ state: string, doing: string, since: string } | null} [status]
 * @param {{ parked?: boolean }} [options] parked: the sync lifecycle says the halo is parked
 */
export const explain_halo = (
  status = read_halo_status(),
  { parked = false } = {}
) => {
  if (parked) return 'The halo is sleeping. Type in the terminal to wake it.'
  if (status?.state === HALO_STEP.states.starting)
    return `Realness is starting on this computer: ${status.doing} (since ${clock(status.since)}). This page retries on its own.`
  if (status?.state === HALO_STEP.states.failed)
    return `Realness did not start on this computer: ${status.doing}. Check the terminal running npm run local.`
  if (status?.state === HALO_STEP.states.stopped)
    return 'Realness is stopped on this computer. Start it with npm run local.'
  return 'The agent server is not answering. If npm run local is starting, wait; otherwise start it.'
}
