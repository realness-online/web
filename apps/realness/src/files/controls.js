/**
 * s1: the Mac's sync controls. Pause and local-only are marker files in the
 * harness state folder; the bandwidth limit is an HTML `sync-limit` page
 * there. Transfers read the limit on each run and pace their bytes by it.
 */
import { existsSync as exists_sync } from 'node:fs'
import {
  mkdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { item_html, read_item } from '#root/lib/items.js'
import { MS_PER_SECOND, KIB } from '#root/lib/units.js'
import { write_whole } from '#root/src/files/whole.js'

export const SYNC_PAUSED = 'sync-paused'
export const SYNC_LOCAL_ONLY = 'sync-local-only'
const SYNC_CONTROL = 'sync-control.html'

export const control_path = state => join(state, SYNC_CONTROL)
const pause_path = state => join(state, SYNC_PAUSED)
export const local_only_path = state => join(state, SYNC_LOCAL_ONLY)

export const sync_paused = state => exists_sync(pause_path(state))
export const local_only = state => exists_sync(local_only_path(state))
export const paused_message = state =>
  `sync paused: remove ${pause_path(state)} to resume`

const write_marker = async (path, on) => {
  if (!on) {
    await rm(path, { force: true })
    return
  }
  await mkdir(dirname(path), { recursive: true })
  await write_file(path, '')
}

export const set_paused = (state, on) => write_marker(pause_path(state), on)
export const set_local_only = (state, on) =>
  write_marker(local_only_path(state), on)

/** The bandwidth limit in KiB/s, or 0 when there is none. */
export const read_limit = html => {
  const item = read_item(String(html ?? ''), 'sync-limit')
  const kib = Number(item?.kib ?? 0)
  return Number.isFinite(kib) && kib > 0 ? kib : 0
}

export const load_limit = async state =>
  read_limit(
    await read_file(control_path(state), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return ''
      throw error
    })
  )

export const save_limit = async (state, kib) => {
  await mkdir(state, { recursive: true })
  await write_whole(
    control_path(state),
    item_html('sync-limit', {
      kib: String(kib),
      updated: new Date().toISOString()
    })
  )
}

const sleep = ms =>
  new Promise(done => {
    setTimeout(done, ms)
  })

/**
 * Wait for the bytes moved at `kib` KiB/s. A zero or missing limit returns a
 * no-op pacer. `now` and `wait` are injectable for deterministic specs.
 * @param {{ kib?: number, now?: () => number, wait?: (ms: number) => Promise<unknown> }} [options]
 * @returns {(bytes: number) => Promise<void>}
 */
export const pacer = ({ kib = 0, now = Date.now, wait = sleep } = {}) => {
  const rate = Number(kib) * KIB
  if (!Number.isFinite(rate) || rate <= 0) return async () => {}
  let next = 0
  return async bytes => {
    const size = Number(bytes)
    if (!Number.isFinite(size) || size <= 0) return
    const at = now()
    const start = Math.max(at, next)
    const finish = start + (size * MS_PER_SECOND) / rate
    next = finish
    const delay = finish - at
    if (delay > 0) await wait(delay)
  }
}

/** Pace a store's puts and gets by the chosen limit. */
export const paced_store = (store, options = {}) => {
  const pace = pacer(options)
  if (!options.kib) return store
  return {
    ...store,
    async put(key, body, guards) {
      await pace(Buffer.byteLength(body))
      return store.put(key, body, guards)
    },
    async get(key) {
      const found = await store.get(key)
      const bytes = found?.body?.byteLength ?? 0
      if (bytes) await pace(bytes)
      return found
    }
  }
}
