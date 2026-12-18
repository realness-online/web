/**
 * h4: light VMs. A harness whose package.json sets `realness.light` starts
 * its VMs light: session history older than `days`, and any file over
 * `bytes`, stays in storage. The skipped names live in the state folder, so
 * the VM's own sync neither pulls them nor reads their absence as a delete.
 * Reading one fetches it: `realness fetch <path>`, or the light-fetch hook.
 */
import {
  existsSync as exists_sync,
  readFileSync as read_file_sync
} from 'node:fs'
import { mkdir, writeFile as write_file } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MIB, MS_PER_DAY } from '#root/lib/units.js'
import { add_to_start_copy } from './start-copy.js'

const SESSIONS = '.pi/agent/sessions'
const LIGHT_DEFAULTS = { days: 14, bytes: 2 * MIB }
const FILE = 'light.json'
const ORG = /^orgs\/\+[a-z][a-z0-9-]{0,62}(\/|$)/

/** `realness.light` from package.json text: null when unset, defaults filled in. */
export const light_policy = package_text => {
  if (!package_text) return null
  let light
  try {
    light = JSON.parse(package_text).realness?.light
  } catch {
    return null
  }
  if (!light) return null
  const policy = { ...LIGHT_DEFAULTS, ...(light === true ? {} : light) }
  for (const key of ['days', 'bytes'])
    if (!Number.isFinite(policy[key]) || policy[key] <= 0)
      throw new Error(`realness.light.${key} must be a positive number`)

  return policy
}

/** Names a light VM leaves in storage: any file over `bytes`, history older than `days`. */
export const light_skips = (
  listing,
  policy,
  now = Date.now(),
  sessions = SESSIONS
) => {
  const oldest = now - policy.days * MS_PER_DAY
  const skips = []
  for (const [name, { size, updated }] of Object.entries(listing)) {
    const old_history =
      name.startsWith(`${sessions}/`) && Date.parse(updated) < oldest
    if (size > policy.bytes || old_history) skips.push(name)
  }
  return skips.sort()
}

const read_state = state => {
  const file = join(state, FILE)
  if (!exists_sync(file)) return {}
  return JSON.parse(read_file_sync(file, 'utf8'))
}

/** The harness paths this VM left in storage; empty on a full VM or desktop. */
export const read_skipped = state => new Set(read_state(state).skipped ?? [])

/** Folders this VM pulled whole with `realness load`. */
export const read_loaded = state => new Set(read_state(state).loaded ?? [])

const write_state = async (state, skipped, loaded) => {
  await mkdir(state, { recursive: true })
  await write_file(
    join(state, FILE),
    `${JSON.stringify(
      {
        skipped: [...skipped].sort(),
        loaded: [...(loaded ?? [])].sort()
      },
      null,
      2
    )}\n`
  )
}

export const write_skipped = async (state, skipped) => {
  await write_state(state, skipped, [])
}

const pull = async ({ root, state, store, folder, names, label, remote }) => {
  const report = await store.sync(
    join(root, folder),
    `${remote}${folder === '.' ? '' : `${folder}/`}`,
    { state, only: names, max_bytes: Infinity }
  )
  if (report.conflicts.length)
    throw new Error(`${label}: ${report.conflicts.join(', ')}`)
}

/**
 * Pull one skipped file, then stop skipping it. A path that was never
 * skipped is left alone; the answer says which.
 */
export const fetch_skipped = async ({
  root,
  state,
  store,
  path,
  remote = 'can://~/'
}) => {
  const org = ORG.test(path)
  const skipped = read_skipped(state)
  if (!org && !skipped.has(path)) return { path, fetched: false }
  const folder = dirname(path)
  await pull({
    root,
    state,
    store,
    folder,
    names: [basename(path)],
    label: `fetch ${path}`,
    remote: org ? 'can://' : remote
  })
  await add_to_start_copy(root, state, path)
  if (!org) {
    skipped.delete(path)
    await write_state(state, skipped, read_loaded(state))
  }
  return { path, fetched: true }
}

/** Normalize `realness load` input to a harness-relative folder path. */
export const folder_name = folder =>
  String(folder ?? '')
    .replace(/^\/realness\//, '')
    .replace(/^\.\//, '')
    .replace(/^\/+|\/+$/g, '')

/**
 * Pull every skipped file under one folder, then mark the folder loaded.
 * Files in other folders stay in storage.
 */
export const load_folder = async ({
  root,
  state,
  store,
  folder,
  remote = 'can://~/'
}) => {
  const name = folder_name(folder)
  if (!name || name === '.') throw new Error('usage: realness load <folder>')
  const org = ORG.test(name)
  const skipped = read_skipped(state)
  const inside = org
    ? Object.keys(await store.walk(`can://${name}/`))
        .map(file => `${name}/${file}`)
        .sort()
    : [...skipped].filter(path => path.startsWith(`${name}/`)).sort()
  if (!inside.length) return { folder: name, files: [], fetched: 0 }
  await pull({
    root,
    state,
    store,
    folder: name,
    names: inside.map(path => path.slice(name.length + 1)),
    label: `load ${name}`,
    remote: org ? 'can://' : remote
  })
  await add_to_start_copy(root, state, inside)
  for (const path of inside) skipped.delete(path)
  const loaded = read_loaded(state)
  loaded.add(name)
  await write_state(state, skipped, loaded)
  return { folder: name, files: inside, fetched: inside.length }
}
