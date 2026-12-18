/** Read-only recovery through the normal sync client; no storage credential. */
import { connect as net_connect } from 'node:net'
import { existsSync as exists_sync } from 'node:fs'
import {
  chmod,
  copyFile as copy_file,
  mkdir,
  readFile as read_file,
  stat,
  utimes,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, basename, join, relative } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { client } from '#root/src/files/client.js'
import { apply_deferred, is_own, within } from './harness.js'
import { state_path, runtime_sessions_path } from './settings.js'
import { prepare_actor_state } from './state.js'
import { write_start_copy } from './start-copy.js'
import { limit_path } from '#root/src/files/paths.js'
import { skipped as never_synced } from '#root/src/files/skip.js'
import { STARTER_DIRECTORY, STARTER_FILE } from '#root/src/files/starter.js'
import { write_skipped } from './light.js'
import { HTTP } from '#root/lib/http.js'
import {
  MEMORY_FOLDER,
  MEMORY_LOCAL,
  holds_synced,
  in_memory,
  is_synced
} from '#root/src/files/own.js'
/* eslint-disable no-await-in-loop -- paths pull one at a time to bound memory on a small VM */

/** How long a halo door gets to answer before recovery gives up. */
const DOOR_TIMEOUT_MS = 10_000

/**
 * Ask the halo door for a pass. The door is one unix socket in both runtimes
 * (`/run/realness/door.sock`; a box makes it, Firecracker relays it over
 * vsock), so this speaks only node's own net. REALNESS_DOOR overrides the
 * path, as it does for the guest scripts. REALNESS_RECOVERY_PASS skips the
 * door: the halo signed the pass when it launched this recovery.
 */
export const door_pass = (op = 'recovery-pass') => {
  if (process.env.REALNESS_RECOVERY_PASS && op === 'recovery-pass')
    return Promise.resolve(process.env.REALNESS_RECOVERY_PASS)
  return ask_unix_door(
    process.env.REALNESS_DOOR ?? '/run/realness/door.sock',
    op
  )
}

const ask_unix_door = (path, op) =>
  new Promise((resolve, reject) => {
    const socket = net_connect(path)
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('halo door timed out'))
    }, DOOR_TIMEOUT_MS)
    socket.on('connect', () => socket.write(`${JSON.stringify({ op })}\n`))
    socket.on('data', chunk => {
      clearTimeout(timer)
      socket.destroy()
      try {
        const answer = JSON.parse(chunk.toString().split('\n')[0])
        if (!answer.ok)
          return reject(
            new Error(answer.error || 'halo door did not issue a pass')
          )
        resolve(answer.pass)
      } catch (error) {
        reject(error)
      }
    })
    socket.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
  })

/**
 * A door pass that renews itself: a 401 issues a fresh pass and asks once more.
 * @param {() => Promise<string>} issue
 * @param {typeof fetch} fetcher
 * @returns {Promise<{ token: () => string, fetcher: typeof fetch }>}
 */
const renewing_pass = async (issue, fetcher) => {
  let pass = await issue()
  return {
    token: () => pass,
    fetcher: async (url, options = {}) => {
      const response = await fetcher(url, options)
      if (response.status !== HTTP.UNAUTHORIZED) return response
      pass = await issue()
      return fetcher(url, {
        ...options,
        headers: { ...options.headers, authorization: `Bearer ${pass}` }
      })
    }
  }
}

/**
 * @param {string | null} starter
 * @returns {Promise<string[]>}
 */
const starter_files = async starter => {
  if (!starter) return []
  const manifest = JSON.parse(
    await read_file(join(starter, STARTER_FILE), 'utf8').catch(() => '{}')
  )
  return Object.keys(manifest.files ?? {})
}

/**
 * What a whole recovery leaves in the store: anything a harness never wrote,
 * and memory, which lands at its local path on its own.
 * @param {string[]} managed
 */
const outside_of = managed => {
  const shipped = new Set(managed)
  return (path, is_dir = false) =>
    in_memory(path) ||
    !(
      is_synced(path) ||
      shipped.has(path) ||
      (is_dir &&
        (holds_synced(path) ||
          managed.some(name => name.startsWith(`${path}/`))))
    )
}

/**
 * Lay back the shipped files a pull removed. The store carries a person's own
 * files; `.pi/bin` and the rest of the program never upload, so a starter file
 * the store lacks is not a deletion.
 * @param {string | null} starter the shipped harness, or null
 * @param {string} root
 */
const relayout_code = async (starter, root) => {
  const MODE_BITS = 0o777
  if (!starter) return []
  const relaid = []
  for (const path of await starter_files(starter)) {
    if (is_own(path) || !limit_path(path) || never_synced(path)) continue
    const target = join(root, path)
    if (exists_sync(target)) continue
    const mode = (await stat(join(starter, path))).mode & MODE_BITS
    await mkdir(dirname(target), { recursive: true })
    await copy_file(join(starter, path), target)
    await chmod(target, mode)
    relaid.push(path)
  }
  return relaid
}

/**
 * Session files keep the times sync recorded, so the newest session is still
 * the newest after a recovery writes them all at once.
 * @param {{ walk_stats: (path: string) => Promise<Record<string, { updated: string }>> }} store
 * @param {string} saved where the harness lives in the store
 * @param {string} root
 * @param {Record<string, { updated: string }> | null} [times] already read from the saved folder
 */
const restore_session_times = async (store, saved, root, times = null) => {
  const folder = runtime_sessions_path(root)
  const listed =
    times ?? (await store.walk_stats(`${saved}${folder}/`).catch(() => ({})))
  for (const [name, { updated }] of Object.entries(listed)) {
    const at = new Date(updated)
    if (Number.isNaN(at.getTime())) continue
    await utimes(join(root, folder, name), at, at).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
  }
}

/**
 * Pull the harness back onto a light VM. Returns `[count, applied]`, with a
 * `light` property when the run used the path-limited light mode.
 * @param {string} url sync's base URL
 * @param {() => Promise<string>} issue a fresh door pass
 * @param {string} [root]
 * @param {{ state?: string, fetcher?: typeof fetch, starter?: string | null, keep_local?: string[] }} [options] keep_local: paths this box keeps from its own disk, not sync
 * @returns {Promise<[number, string[]] & { light: { skipped: number } | null }>}
 */
export const recover = async (
  url,
  issue,
  root = '/realness',
  {
    state: state_option = join(root, state_path(root)),
    fetcher = fetch,
    starter = exists_sync(join(STARTER_DIRECTORY, STARTER_FILE))
      ? STARTER_DIRECTORY
      : null,
    keep_local = []
  } = {}
) => {
  const state = await prepare_actor_state(root, { state: state_option })
  /**
   * Where the harness settings are read: this root once it has its own
   * `package.json`, else the starter it will be laid from. Sync never carries
   * `package.json`, so a fresh actor has none until the starter lands.
   */
  const settings_root = () =>
    starter && !exists_sync(join(root, 'package.json')) ? starter : root
  const pass = await renewing_pass(issue, fetcher)
  const claims = JSON.parse(
    Buffer.from(pass.token().split('.')[0], 'base64url').toString()
  )
  const base = `can://people/${claims.phone}/`
  const store = client({ url, token: pass.token, fetcher: pass.fetcher })
  const exclude = path => !limit_path(path)
  let count = 0
  /**
   * Paths this machine already holds as the main copy (the host vault): recovery
   * never writes there, whatever the store has.
   */
  const pull = async (remote, local, options = {}) => {
    const prefix = relative(root, local)
    if (prefix && (never_synced(prefix) || within(keep_local, prefix))) return
    const inner = options.exclude ?? exclude
    const report = await store.sync(local, remote, {
      state,
      sessions: join(root, runtime_sessions_path(settings_root())),
      pull_only: true,
      ...options,
      exclude: (path, is_dir) =>
        never_synced(path) ||
        within(keep_local, prefix ? `${prefix}/${path}` : path) ||
        inner(path, is_dir)
    })
    count += report.pulled.length + report.adopted.length
  }
  const optional = async path => {
    try {
      return await store.cat(path)
    } catch (error) {
      if (error.status === HTTP.FORBIDDEN || error.status === HTTP.NOT_FOUND)
        return null
      throw error
    }
  }
  /** Plan `!path` exclusions: never pulled, even when the store still holds them. */
  const excluded = new Set()
  const pull_path = async (path, base_url = base) => {
    const base = base_url
    if (!limit_path(path)) throw new Error(`unsafe path limit: ${path}`)
    if (never_synced(path)) return
    let names
    try {
      names = await store.walk(`${base}${path}/`)
    } catch (error) {
      if (error.status !== HTTP.NOT_FOUND) throw error
    }
    if (names && Object.keys(names).length) {
      const kept = Object.fromEntries(
        Object.entries(names).filter(
          ([name]) =>
            !never_synced(`${path}/${name}`) &&
            !within(excluded, `${path}/${name}`)
        )
      )
      return pull(`${base}${path}/`, join(root, path), {
        remote_files: kept,
        baseline: true,
        exclude: name =>
          never_synced(`${path}/${name}`) || within(excluded, `${path}/${name}`)
      })
    }
    let version
    try {
      version = await store.version(`${base}${path}`)
    } catch (error) {
      if (error.status === HTTP.FORBIDDEN) return
      throw error
    }
    if (!version) return
    await pull(
      `${base}${dirname(path) === '.' ? '' : `${dirname(path)}/`}`,
      join(root, dirname(path)),
      {
        only: [basename(path)],
        remote_files: { [basename(path)]: version },
        baseline: true
      }
    )
  }
  const saved = base
  const pending = await optional(`${saved}.pi/agent/deferred.json`)
  /** @type {{ skipped: number } | null} */
  let light = null
  /** @type {Record<string, { updated: string }> | null} */
  let session_times = null
  if (claims.paths !== undefined)
    for (const path of claims.paths) await pull_path(path, base)
  else {
    const outside = outside_of(await starter_files(starter))
    await pull_path('package.json', saved)
    const listing = await store.walk_stats(saved)
    const names = Object.keys(listing)
    const sessions = `${runtime_sessions_path(settings_root())}/`
    const session_entries = Object.entries(listing).filter(([name]) =>
      name.startsWith(sessions)
    )
    const newest = session_entries.sort(
      ([a_name, a], [b_name, b]) =>
        Date.parse(b.updated) - Date.parse(a.updated) ||
        b_name.localeCompare(a_name)
    )[0]?.[0]
    session_times = Object.fromEntries(
      session_entries.map(([name, meta]) => [name.slice(sessions.length), meta])
    )
    const loaded = new Set([
      'package.json',
      newest,
      ...Object.keys(pending ? JSON.parse(pending.toString()) : {})
    ])
    const skips = names
      .filter(
        name =>
          !outside(name) &&
          is_synced(name) &&
          !loaded.has(name) &&
          name.includes('/') &&
          (!name.startsWith('.pi/') || name.startsWith(sessions))
      )
      .sort()
    const skipped = new Set(skips)
    await write_skipped(state, skips)
    const included = names.filter(name => !outside(name) && !skipped.has(name))
    const remote_files = Object.fromEntries(
      (
        await Promise.all(
          included.map(async name => [
            name,
            await store.version(`${saved}${name}`)
          ])
        )
      ).filter(([, version]) => version)
    )
    await pull(saved, root, {
      starter,
      baseline: true,
      remote_files,
      exclude: (path, is_dir) =>
        !limit_path(path) ||
        never_synced(path) ||
        outside(path, is_dir) ||
        skipped.has(path)
    })
    await pull(`${saved}${MEMORY_FOLDER}/`, join(root, MEMORY_LOCAL))
    light = { skipped: skips.length }
  }
  await restore_session_times(store, saved, root, session_times)
  const relaid = await relayout_code(starter, root)
  await write_start_copy(root, state)
  const applied = await apply_deferred(
    root,
    Object.fromEntries(
      Object.entries(pending ? JSON.parse(pending.toString()) : {}).filter(
        ([path]) => !never_synced(path) && !within(keep_local, path)
      )
    )
  )
  return Object.assign(/** @type {[number, string[]]} */ ([count, applied]), {
    light,
    relaid
  })
}

if (process.argv[1] === file_url_to_path(import.meta.url)) {
  const root = '/realness'
  const [, , url] = process.argv
  if (!url || !/^https?:\/\//.test(url))
    throw new Error('usage: realness-recover <sync-url>')
  const owner = await stat(root)
  const { getuid, setgroups, setgid, setuid } = process
  if (getuid?.() === 0 && owner.uid !== 0) {
    if (!setgroups || !setgid || !setuid)
      throw new Error('dropping privileges needs setgroups, setgid, and setuid')
    setgroups([])
    setgid(owner.gid)
    setuid(owner.uid)
  }
  const state = await prepare_actor_state(root)
  const keep_local = (process.env.REALNESS_KEEP_LOCAL ?? '')
    .split(',')
    .map(path => path.trim())
    .filter(Boolean)
  const recovered = await recover(url, door_pass, root, { state, keep_local })
  const [count, applied] = recovered
  await mkdir(join(state, 'recovery'), { recursive: true })
  await write_file(join(state, 'recovery/url'), `${url}\n`)
  const left = recovered.light
    ? `, left ${recovered.light.skipped} in storage (light)`
    : ''
  console.info(
    `pulled ${count} files, replayed ${applied.length} pending edits${left}`
  )
}
