/**
 * k4: an actor's vault stays current. Each turn start reads the owner's
 * `sync-hash.html`, and pulls each `vault/` folder whose hash moved since the
 * last turn. A file the actor changed waits for its own return; a file the
 * cloud deleted goes, unless the actor changed it. Pulled files join the
 * start copy, so a return does not send them back.
 */
import {
  mkdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { SYNC_HASH, read_sync_hash } from '#root/src/can/marks.js'
import {
  changed_folders,
  read_seen,
  seen_html
} from '#root/src/files/sync-check.js'
import { is_synced } from '#root/src/files/own.js'
import { version_sync } from '#root/src/files/version-node.js'
import { HTTP } from '#root/lib/http.js'
import { actor_client, actor_url } from './actor.js'
import { within } from './harness.js'
import { read_start_copy, write_start_copy } from './start-copy.js'

const SEEN = 'vault-seen.html'
const BASE = 'can://~/'

/**
 * @typedef {{ cat: (path: string) => Promise<Buffer>, walk: (path: string) => Promise<Record<string, string>> }} RefreshStore
 */

const missing = error =>
  error.status === HTTP.NOT_FOUND || error.status === HTTP.FORBIDDEN

/** @param {RefreshStore} store @param {string} path */
const optional = (store, path) =>
  store.cat(path).catch(error => {
    if (missing(error)) return null
    throw error
  })

/** The files in one sync folder: `vault` holds only its top files. */
const remote_files = async (store, folder) => {
  const names = await store.walk(`${BASE}${folder}/`).catch(error => {
    if (missing(error)) return {}
    throw error
  })
  return Object.fromEntries(
    Object.entries(names)
      .filter(([name]) => folder !== 'vault' || !name.includes('/'))
      .map(([name, version]) => [`${folder}/${name}`, version])
  )
}

/** Whether a path sits in `folder` as the hash page counts it. */
const in_folder = (path, folder) =>
  folder === 'vault' ? dirname(path) === 'vault' : path.startsWith(`${folder}/`)

/** @param {string} path @returns {Promise<string | null>} */
const local_version = async path => {
  const bytes = await read_file(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  return bytes ? version_sync(bytes) : null
}

/**
 * @param {{ root: string, state: string, store: RefreshStore, keep_local?: string[] }} options
 * @returns {Promise<{ pulled: string[], deleted: string[], kept: string[] }>}
 */
/* eslint-disable no-await-in-loop -- one file at a time on a small VM */
export const refresh_vault = async ({
  root,
  state,
  store,
  keep_local = []
}) => {
  /** @type {{ pulled: string[], deleted: string[], kept: string[] }} */
  const report = { pulled: [], deleted: [], kept: [] }
  if (within(keep_local, 'vault')) return report
  const page_bytes = await optional(store, `${BASE}${SYNC_HASH}`)
  if (!page_bytes) return report
  const page = read_sync_hash(page_bytes.toString())
  const seen_file = join(state, SEEN)
  const seen = read_seen(await read_file(seen_file, 'utf8').catch(() => null))
  const folders = changed_folders(page, seen).filter(
    folder => folder === 'vault' || folder.startsWith('vault/')
  )
  const started = await read_start_copy(state).catch(() => new Map())
  for (const folder of folders) {
    const remote = await remote_files(store, folder)
    for (const [path, version] of Object.entries(remote)) {
      if (!is_synced(path)) continue
      const file = join(root, path)
      const now = await local_version(file)
      if (now === version) continue
      if (now !== (started.get(path) ?? null)) {
        report.kept.push(path)
        continue
      }
      const bytes = await store.cat(`${BASE}${path}`)
      await mkdir(dirname(file), { recursive: true })
      await write_file(file, bytes)
      started.set(path, version_sync(bytes))
      report.pulled.push(path)
    }
    for (const [path, version] of started) {
      if (!in_folder(path, folder) || path in remote) continue
      if ((await local_version(join(root, path))) !== version) {
        report.kept.push(path)
        continue
      }
      await rm(join(root, path), { force: true })
      started.delete(path)
      report.deleted.push(path)
    }
  }
  if (report.pulled.length || report.deleted.length)
    await write_start_copy(root, state, started)
  await write_file(seen_file, seen_html(page))
  return report
}

/**
 * k4: the turn-start pull, with the actor's own pass and the owner's URL.
 * @param {{ root: string, state: string, url?: () => Promise<string>, issue?: () => Promise<string>, keep_local?: string[] }} options
 * @returns {Promise<{ pulled: string[], deleted: string[], kept: string[] } | null>}
 */
export const refresh_actor = async ({
  root,
  state,
  url = () => actor_url(root, state),
  issue,
  keep_local = (process.env.REALNESS_KEEP_LOCAL ?? '')
    .split(',')
    .map(path => path.trim())
    .filter(Boolean)
}) => {
  const { store } = await actor_client({ url: await url(), state, issue })
  return refresh_vault({ root, state, store, keep_local })
}
