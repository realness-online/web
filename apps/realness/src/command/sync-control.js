/**
 * `realness sync pause|resume|bandwidth|local-only|status`: set and read the
 * Mac's sync controls from the command line.
 */
import {
  load_limit,
  local_only,
  save_limit,
  set_local_only,
  set_paused,
  sync_paused
} from '#root/src/files/controls.js'
import { find_root, use_harness_state } from '#root/src/harness/harness.js'
import { CapabilityError } from './files.js'

const USAGE =
  'usage: realness sync pause|resume|status | bandwidth <kib-per-second|off> | local-only [on|off]'

const value_of = rest => rest.find(arg => !arg.startsWith('--'))

/**
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.root]
 * @param {string} [options.state]
 * @param {boolean} [options.json]
 * @param {NodeJS.WriteStream & { fd: 1 }} [options.stdout]
 */
export const run_sync_control = async (
  args,
  {
    root: root_option,
    state: state_option,
    json = false,
    stdout = process.stdout
  } = {}
) => {
  const root = root_option ?? find_root()
  if (!root) throw new CapabilityError('usage', USAGE)
  const state = state_option ?? use_harness_state(root)
  const [command, ...rest] = args
  const status = async () => ({
    paused: sync_paused(state),
    kib: await load_limit(state),
    local_only: local_only(state)
  })
  const print = (result, text) => {
    if (json)
      stdout.write(`${JSON.stringify({ ok: true, command: 'sync', result })}\n`)
    else stdout.write(`${text}\n`)
    return 0
  }
  if (command === 'pause') {
    await set_paused(state, true)
    return print({ paused: true }, 'sync paused')
  }
  if (command === 'resume') {
    await set_paused(state, false)
    return print({ paused: false }, 'sync resumed')
  }
  if (command === 'status') {
    const found = await status()
    return print(
      found,
      `sync ${found.paused ? 'paused' : 'running'}, bandwidth ${found.kib ? `${found.kib} KiB/s` : 'off'}, local only ${found.local_only ? 'on' : 'off'}`
    )
  }
  if (command === 'bandwidth' || command === 'limit') {
    const value = value_of(rest)
    if (value === undefined) throw new CapabilityError('usage', USAGE)
    const off = ['off', 'unlimited', 'none'].includes(value)
    const kib = off ? 0 : Number(value)
    if (!Number.isFinite(kib) || kib < 0)
      throw new CapabilityError('usage', USAGE)
    await save_limit(state, kib)
    return print({ kib }, `bandwidth: ${kib ? `${kib} KiB/s` : 'off'}`)
  }
  if (command === 'local-only') {
    const value = value_of(rest) ?? 'on'
    let on
    if (['on', 'true', '1'].includes(value)) on = true
    else if (['off', 'false', '0'].includes(value)) on = false
    else throw new CapabilityError('usage', USAGE)
    await set_local_only(state, on)
    return print({ local_only: on }, `local only: ${on ? 'on' : 'off'}`)
  }
  throw new CapabilityError('usage', USAGE)
}
