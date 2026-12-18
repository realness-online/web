/**
 * z4, l4: the Mac's `vault/` goes up only, the Mac's copy winning over the
 * cloud's, so no `.conflict` file is ever written. A file the Mac deleted goes
 * from the store when the record knew it; a file the record never saw stays.
 * `quarantine/` and org folders move both ways: others' changes come in there.
 * Every write is guarded by the version it started from.
 *
 * Both ways: the side that moved from the record wins, and both moving keeps
 * both, the cloud copy landing as `x.conflict.ext`. A lost record is safe:
 * every file looks new, so identical ones match and the rest keep both.
 */
import {
  mkdir,
  readFile as read_file,
  readdir,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { MAX_BYTES } from '#root/src/files/client.js'
import { local_paths } from '#root/src/files/upload.js'
import { skipped } from '#root/src/files/skip.js'
import { style_local } from '#root/src/files/preview-styles.js'
import {
  OpenSession,
  disk_bytes,
  new_local_path,
  read_local,
  sync_names,
  version_local
} from '#root/src/files/session-gz.js'
import { version_sync } from '#root/src/files/version-node.js'
import { ORG_OWN } from '#root/src/can/marks.js'
import { orgs_of } from '#root/src/sync/orgs.js'
import { PLAN_PATH } from '#root/src/sync/vault-plans.js'
import {
  affects_graph,
  bump_revision,
  revision_written
} from '#root/src/sync/plan-graph.js'
import { item_html, read_item } from '#root/lib/items.js'
import { write_whole } from '#root/src/files/whole.js'
import { case_collisions } from './case-names.js'
import { safe_target } from './safe-target.js'
import {
  load_tombstones,
  save_tombstones,
  tombstone_path
} from '#root/src/files/tombstones.js'
import { carried_itemid } from '#root/lib/carried-itemid.js'
/* eslint-disable no-await-in-loop -- one folder at a time; files inside move in lanes */

const bump_after = async (store, key) => {
  if (!affects_graph(key)) return
  bump_revision(store)
  if (key.endsWith('/members.html') || key.endsWith('/rights.html'))
    await revision_written(store)
}

/** The folders that sync both ways, each at its own path on the Mac and in the store. */
const TWO_WAY = ['vault', 'quarantine']

/** The Mac's own top files; each goes up only, the Mac's copy winning. */
const OWN_FILES = ['AGENTS.md', '.ignore', 'rights.html']

/** An org's `data/` is written by its export alone; the Mac never syncs it. */
const EXPORTED = 'data/'

/** Vault files the cloud writes, not the Mac: a trusted sync keeps them. */
const CLOUD_OWN = /^(\.memory\/|Sessions-public\/|Refusals\.html$)/

/** How many files move at the same time; each write is guarded by its own version. */
const AT_ONCE = 16

/** Where the cloud copy of a name lands on the Mac when both sides moved. */
const conflict_path = name => {
  const dot = name.lastIndexOf('.')
  const slash = name.lastIndexOf('/')
  return dot > slash
    ? `${name.slice(0, dot)}.conflict${name.slice(dot)}`
    : `${name}.conflict`
}

/** A copy an earlier conflict left; it never gets a copy of its own. */
const is_conflict_copy = name =>
  /\.conflict(\.[^./]*)?$/.test(name.split('/').at(-1) ?? name)

/** What the last run agreed on, per folder path. A lost or broken record is empty. */
const read_record = async path => {
  try {
    return JSON.parse(await read_file(path, 'utf8'))
  } catch {
    return {}
  }
}

/** @param {string} path @param {Record<string, string>} record */
const save_record = async (path, record) => {
  await mkdir(dirname(path), { recursive: true })
  const sorted = Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))
  )
  await write_whole(path, `${JSON.stringify(sorted, null, 2)}\n`)
}

/** A second sync waits for the first, so neither saves over the other's record. */
const LOCK_WAIT_MS = 300_000
const LOCK_POLL_MS = 50

const pause = ms =>
  new Promise(resolve => {
    setTimeout(resolve, ms)
  })

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** Take the lock, or take over one a dead process left. */
const take_lock = async (path, deadline) => {
  try {
    await write_file(path, String(process.pid), { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const holder = Number(await read_file(path, 'utf8').catch(() => ''))
    if (!holder || !alive(holder)) {
      await rm(path, { force: true })
      return take_lock(path, deadline)
    }
    if (Date.now() > deadline)
      throw new Error(`sync is still locked by ${holder}`)
    await pause(LOCK_POLL_MS)
    return take_lock(path, deadline)
  }
}

/**
 * One sync per record at a time: a run holds `<record>.lock` and the next waits.
 * @template T @param {string} record @param {() => Promise<T>} run @returns {Promise<T>}
 */
const with_lock = async (record, run) => {
  const path = `${record}.lock`
  await mkdir(dirname(path), { recursive: true })
  await take_lock(path, Date.now() + LOCK_WAIT_MS)
  try {
    return await run()
  } finally {
    await rm(path, { force: true })
  }
}

/** How long a push stays on the conflicts page: long enough to name an echo. */
const PUSH_HOURS = 1

const HOUR_MS = 3_600_000
const SECOND_MS = 1000

/**
 * This run's pushes and copies, added to `conflicts.html` beside the record.
 * A copy names the three versions and the run, so its cause is read, not guessed.
 * @param {string} record @param {{ record_read: string, pushed: string[], kept_both: string[], copies: Record<string, unknown>[] }} run @param {Record<string, string>} next
 */
const save_ledger = async (
  record,
  { record_read, pushed, kept_both, copies },
  next
) => {
  const moved = [...pushed, ...kept_both]
  if (moved.length === 0 && copies.length === 0) return
  const path = join(dirname(record), 'conflicts.html')
  const at = new Date().toISOString()
  const who = {
    pid: String(process.pid),
    command: process.argv.slice(1).join(' '),
    started: new Date(Date.now() - process.uptime() * SECOND_MS).toISOString(),
    record_read
  }
  const cutoff = Date.now() - PUSH_HOURS * HOUR_MS
  const kept = (await read_file(path, 'utf8').catch(() => ''))
    .split('\n')
    .filter(line => {
      const push = read_item(line, 'sync-push')
      return line && (!push || Date.parse(push.at) > cutoff)
    })
  const added = [
    ...copies.map(copy =>
      item_html('sync-conflict', { ...copy, ...who, record_saved: at })
    ),
    ...moved.map(key =>
      item_html('sync-push', { file: key, version: next[key], at, ...who })
    )
  ].map(line => line.trimEnd())
  await write_whole(path, `${[...kept, ...added].join('\n')}\n`)
}

/** A session transcript: kept packed on disk, synced as plain `x.html`. */
const SESSION = /(^|\/)(Sessions|sessions)\//

/** A vault plan: chat and actors edit it in the cloud while the Mac sleeps. */
const PLAN = /^vault\/(?:Archive\/)?Projects\//

const PLAN_FOLDERS = ['vault/Projects', 'vault/Archive/Projects']

/** The path with its last extension dropped, so a rename keeps one stem. */
const stem_of = path => {
  const slash = path.lastIndexOf('/')
  const base = path.slice(slash + 1)
  const dot = base.lastIndexOf('.')
  return `${path.slice(0, slash + 1)}${dot > 0 ? base.slice(0, dot) : base}`
}

/** Whether a plan with this itemid lives on the Mac outside its old cloud path. */
const plan_elsewhere = async (root, bytes) => {
  const itemid = carried_itemid(bytes.toString('utf8'))
  if (!itemid) return false
  const orgs = await readdir(join(root, 'orgs'), { withFileTypes: true }).catch(
    () => /** @type {import('node:fs').Dirent[]} */ ([])
  )
  const folders = [
    ...PLAN_FOLDERS,
    ...orgs
      .filter(entry => entry.isDirectory())
      .flatMap(entry => [
        `orgs/${entry.name}/Projects`,
        `orgs/${entry.name}/Archive/Projects`
      ])
  ]
  for (const folder of folders)
    for (const path of await local_paths(root, folder)) {
      const text = await read_file(join(root, path), 'utf8').catch(() => '')
      if (carried_itemid(text) === itemid) return true
    }

  return false
}

/** The Mac's unchanged active plans by itemid. */
const active_plans = async (root, saved) => {
  const found = new Map()
  for (const path of await local_paths(root, 'vault/Projects')) {
    const text = await read_file(join(root, path), 'utf8').catch(() => '')
    const itemid = carried_itemid(text)
    if (!itemid) continue
    const version = await version_local(path, join(root, path)).catch(
      () => null
    )
    if (version && saved[path] === version) found.set(itemid, path)
  }
  return found
}

/**
 * An actor archives a plan in the cloud. Pull the archived copy, remove the
 * Mac's active copy, and drop the old cloud copy, even when its delete never
 * returned. Only an active plan unchanged since the record moves.
 * @param {{ root: string, store: any, base: string, saved: Record<string, string>, next: Record<string, string>, tombstones: Map<string, { side: 'mac' | 'cloud' }>, report: { pulled: string[], deleted: string[], postponed: string[] } }} run
 */
const pull_archived_plans = async ({
  root,
  store,
  base,
  saved,
  next,
  tombstones,
  report
}) => {
  const prefix = 'vault/Archive/Projects/'
  const listed = await store.walk_meta(`${base}${prefix}`).catch(() => ({}))
  const pending = Object.entries(listed).filter(
    ([name]) =>
      saved[`${prefix}${name}`] === undefined &&
      PLAN_PATH.test(`Archive/Projects/${name}`) &&
      tombstones.get(`${prefix}${name}`)?.side !== 'mac'
  )
  if (!pending.length) return
  const active = await active_plans(root, saved)
  for (const [name] of pending) {
    const key = `${prefix}${name}`
    const local = join(root, key)
    const exists = await read_file(local).catch(() => null)
    if (exists) continue
    const bytes = await store.get(`${base}${key}`)
    if (!bytes) continue
    const itemid = carried_itemid(bytes.body.toString('utf8'))
    const old = itemid ? active.get(itemid) : null
    if (!old) continue
    const cloud_old = `${base}${old}`
    const current = await store.stat(cloud_old).catch(() => null)
    if (current) {
      try {
        await store.delete(cloud_old, { if_version: current.version })
      } catch (error) {
        if (error.code === 'conflict') {
          report.postponed.push(old)
          continue
        }
        throw error
      }
      await bump_after(store, cloud_old)
      report.deleted.push(old)
    }
    await write_local(root, key, local, bytes.body)
    await rm(join(root, old), { force: true })
    next[key] = listed[name].version
    delete next[old]
    active.delete(itemid)
    report.pulled.push(key)
  }
}

/**
 * Bytes from the store onto disk, packed again when the file is a session.
 * @param {string} key the sync name @param {string} path @param {Buffer} bytes
 */
const write_local = async (root, key, path, bytes) => {
  await safe_target(root, relative(root, path))
  await mkdir(dirname(path), { recursive: true })
  await write_whole(path, disk_bytes(key, path, bytes))
}

const delete_cloud_version = async ({
  store,
  cloud_key,
  version,
  key,
  report
}) => {
  try {
    await store.delete(cloud_key, { if_version: version })
  } catch (error) {
    if (error.code !== 'conflict') throw error
    report.postponed.push(key)
    return false
  }
  await bump_after(store, cloud_key)
  report.deleted.push(key)
  return true
}

const pull_condition = ({ key, on_mac, here, there, was }) =>
  there !== null &&
  there !== was &&
  ((SESSION.test(key) && (on_mac ? here === was : was === undefined)) ||
    (PLAN.test(key) && on_mac && here === was))

const pull_cloud_file = async ({
  root,
  store,
  prefix,
  key,
  name,
  file,
  there,
  next,
  report
}) => {
  const bytes = await store.get(`${prefix}${name}`)
  if (!bytes) return
  await write_local(root, key, file, bytes.body)
  next[key] = there
  report.pulled.push(key)
}

const push_file = async ({
  store,
  prefix,
  key,
  name,
  file,
  there,
  next,
  report
}) => {
  const version = await push({
    store,
    key: `${prefix}${name}`,
    sync: key,
    file,
    there,
    report
  })
  if (version === null) return false
  next[key] = version
  report.pushed.push(key)
  return true
}

const renamed_or_moved = async ({
  root,
  store,
  prefix,
  key,
  name,
  there,
  was,
  local_names
}) => {
  if (
    was === undefined &&
    there !== null &&
    key.startsWith('vault/') &&
    [...local_names].some(
      other => other !== name && stem_of(other) === stem_of(name)
    )
  )
    return true
  if (
    was !== undefined ||
    there === null ||
    !PLAN.test(key) ||
    !PLAN_PATH.test(key.slice('vault/'.length))
  )
    return false
  const found = await store.get(`${prefix}${name}`).catch(() => null)
  return Boolean(found) && plan_elsewhere(root, found.body)
}

const delete_missing = async ({
  root,
  store,
  prefix,
  key,
  name,
  there,
  was,
  trusted,
  local_names,
  next,
  tombstones,
  report
}) => {
  const tomb = tombstones?.get(key)
  if (tomb?.side === 'mac' && (there === null || tomb.version === there)) {
    if (
      there !== null &&
      !(await delete_cloud_version({
        store,
        cloud_key: `${prefix}${name}`,
        version: there,
        key,
        report
      }))
    )
      return
    delete next[key]
    return
  }
  if (tomb?.side === 'mac') tombstones.delete(key)
  const gone = await renamed_or_moved({
    root,
    store,
    prefix,
    key,
    name,
    there,
    was,
    local_names
  })
  if (was === undefined && !gone && !(trusted && !CLOUD_OWN.test(name))) return
  if (
    there !== null &&
    !(await delete_cloud_version({
      store,
      cloud_key: `${prefix}${name}`,
      version: there,
      key,
      report
    }))
  )
    return
  if (there !== null)
    tombstones?.set(key, { side: 'mac', at: Date.now(), version: there })
  delete next[key]
}

const save_mac_conflict = async ({
  root,
  folder,
  store,
  prefix,
  key,
  name,
  file,
  here,
  there,
  was,
  next,
  report
}) => {
  if (is_conflict_copy(name)) {
    await push_file({ store, prefix, key, name, file, there, next, report })
    return
  }
  const theirs = await store.get(`${prefix}${name}`)
  if (!theirs) return
  const aside = conflict_path(name)
  const aside_file = join(root, folder, aside)
  await write_local(root, key, aside_file, theirs.body)
  const aside_version = version_sync(theirs.body)
  await store
    .put(`${prefix}${aside}`, theirs.body, { if_absent: true })
    .catch(error => {
      if (error.code !== 'conflict') throw error
    })
  report.copies.push({
    file: key,
    copy: `${folder}/${aside}`,
    found: new Date().toISOString(),
    was,
    here,
    there,
    fetched: aside_version
  })
  const version = await push({
    store,
    key: `${prefix}${name}`,
    sync: key,
    file,
    there,
    report
  })
  if (version === null) return
  next[key] = version
  next[`${folder}/${aside}`] = aside_version
  report.kept_both.push(key)
}

/**
 * One name, the Mac's copy winning: a change on the Mac goes up whatever the
 * store holds, a file the Mac no longer has goes from the store when the
 * record knew it, and a file the record never saw stays. Nothing comes down.
 * Trusted, a file the Mac does not have goes from the store record or not.
 * A session or plan the cloud changed while the Mac's copy did not comes down:
 * chat and actors write them in the cloud. A plan the Mac moved, or a vault file
 * renamed to a sibling stem, leaves no old cloud copy behind, even when the sync
 * record never saw it.
 * @param {{ root: string, folder?: string, store: any, prefix: string, key: string, name: string, file: string, on_mac: boolean, here: string | null, there: string | null, was: string | undefined, trusted?: boolean, local_names?: Set<string>, next: Record<string, string>, tombstones: Map<string, { side: 'mac' | 'cloud', at: number, version: string | null }>, report: { pushed: string[], pulled: string[], deleted: string[], unchanged: string[], too_big: string[], postponed: string[] } }} run
 */
const mac_wins = async ({
  root,
  folder = '',
  store,
  prefix,
  key,
  name,
  file,
  on_mac,
  here,
  there,
  was,
  trusted = false,
  local_names = new Set(),
  next,
  tombstones,
  report
}) => {
  if (pull_condition({ key, on_mac, here, there, was })) {
    await pull_cloud_file({
      root,
      store,
      prefix,
      key,
      name,
      file,
      there,
      next,
      report
    })
    return
  }
  if (on_mac && tombstones?.get(key)?.side === 'mac') tombstones.delete(key)
  if (!on_mac) {
    await delete_missing({
      root,
      store,
      prefix,
      key,
      name,
      there,
      was,
      trusted,
      local_names,
      next,
      tombstones,
      report
    })
    return
  }
  if (here !== null && here === there) {
    next[key] = here
    report.unchanged.push(key)
    return
  }
  if (
    was !== undefined &&
    here !== was &&
    there !== null &&
    there !== was &&
    here !== there
  ) {
    await save_mac_conflict({
      root,
      folder,
      store,
      prefix,
      key,
      name,
      file,
      here,
      there,
      was,
      next,
      report
    })
    return
  }
  await push_file({ store, prefix, key, name, file, there, next, report })
}

const read_local_version = async ({ key, file, local, report }) => {
  if (!local) return { here: null, postponed: false }
  await style_local(key, file)
  try {
    return { here: await version_local(key, file), postponed: false }
  } catch (error) {
    if (!(error instanceof OpenSession) && error.code !== 'ENOENT') throw error
    report.postponed.push(key)
    return { here: null, postponed: true }
  }
}

const apply_cloud_tombstone = async ({
  file,
  key,
  here,
  tombstones,
  next,
  report
}) => {
  const tomb = tombstones.get(key)
  if (tomb?.side !== 'cloud') return false
  if (here !== tomb.version) {
    tombstones.delete(key)
    return false
  }
  await rm(file, { force: true })
  delete next[key]
  report.deleted.push(key)
  return true
}

const push_kept_both = async ({
  store,
  prefix,
  key,
  name,
  file,
  there,
  next,
  report
}) => {
  const version = await push({
    store,
    key: `${prefix}${name}`,
    sync: key,
    file,
    there,
    report
  })
  if (version === null) return
  next[key] = version
  report.kept_both.push(key)
}

const both_way_name = async ({
  root,
  folder,
  store,
  prefix,
  key,
  name,
  file,
  local,
  here,
  there,
  was,
  tombstones,
  next,
  report
}) => {
  if (here !== null && here === there) {
    next[key] = here
    report.unchanged.push(key)
    return
  }
  if (!local && was !== undefined && was === there) {
    if (
      !(await delete_cloud_version({
        store,
        cloud_key: `${prefix}${name}`,
        version: there,
        key,
        report
      }))
    )
      return
    delete next[key]
    tombstones.set(key, { side: 'mac', at: Date.now(), version: there })
    return
  }
  if (here === null) {
    const tomb = tombstones.get(key)
    if (tomb?.side === 'mac' && there !== null && tomb.version === there) {
      if (
        !(await delete_cloud_version({
          store,
          cloud_key: `${prefix}${name}`,
          version: there,
          key,
          report
        }))
      )
        return
      delete next[key]
      return
    }
    await pull_cloud_file({
      root,
      store,
      prefix,
      key,
      name,
      file,
      there,
      next,
      report
    })
    return
  }
  if (there === null) {
    if (
      await apply_cloud_tombstone({
        file,
        key,
        here,
        tombstones,
        next,
        report
      })
    )
      return
    if (was !== undefined && was === here) {
      await rm(file, { force: true })
      delete next[key]
      tombstones.set(key, { side: 'cloud', at: Date.now(), version: was })
      report.deleted.push(key)
      return
    }
    await push_file({ store, prefix, key, name, file, there, next, report })
    return
  }
  if (was !== undefined && was === here) {
    await pull_cloud_file({
      root,
      store,
      prefix,
      key,
      name,
      file,
      there,
      next,
      report
    })
    return
  }
  if (was !== undefined && was === there) {
    await push_file({ store, prefix, key, name, file, there, next, report })
    return
  }
  if (is_conflict_copy(name)) {
    await push_file({ store, prefix, key, name, file, there, next, report })
    return
  }
  const theirs = await store.get(`${prefix}${name}`)
  if (!theirs) return
  const aside = conflict_path(name)
  await write_local(root, aside, join(root, folder, aside), theirs.body)
  report.copies.push({
    file: key,
    copy: `${folder}/${aside}`,
    found: new Date().toISOString(),
    was,
    here,
    there,
    fetched: version_sync(theirs.body)
  })
  await push_kept_both({
    store,
    prefix,
    key,
    name,
    file,
    there,
    next,
    report
  })
}

/**
 * One folder both ways, or one way when `wins` is `mac`.
 * @param {{ root: string, store: any, base: string, folder: string, shallow?: boolean, wins?: 'mac' | 'both', trusted?: boolean, saved: Record<string, string>, next: Record<string, string>, tombstones: Map<string, { side: 'mac' | 'cloud', at: number, version: string | null }>, report: { pushed: string[], pulled: string[], deleted: string[], kept_both: string[], copies: Record<string, unknown>[], unchanged: string[], too_big: string[], postponed: string[] } }} run
 */
const one_folder = async ({
  root,
  store,
  base,
  folder,
  shallow = false,
  wins = 'both',
  trusted = false,
  saved,
  next,
  tombstones,
  report
}) => {
  const prefix = `${base}${folder}/`
  const listed = await store.walk_meta(prefix).catch(() => ({}))
  const remote = new Map(
    Object.entries(listed).map(([name, info]) => [name, info.version])
  )
  const local_of = sync_names(
    (await local_paths(root, folder)).map(path => path.slice(folder.length + 1))
  )
  const names = [...new Set([...local_of.keys(), ...remote.keys()])]
    .filter(name => !ORG_OWN.has(name.split('/').at(-1) ?? ''))
    .filter(name => !skipped(name))
    .filter(name => !folder.startsWith('orgs/') || !name.startsWith(EXPORTED))
    .filter(name => !shallow || !name.includes('/'))
    .sort()
  const held = case_collisions(names, new Set(local_of.keys()))
  /** @param {string} name */
  const one_name = async name => {
    const key = `${folder}/${name}`
    if (held.has(name)) {
      report.postponed.push(key)
      if (saved[key] !== undefined) next[key] = saved[key]
      return
    }
    const local = local_of.get(name)
    const file = local
      ? join(root, folder, local)
      : new_local_path(join(root, folder), name, SESSION.test(key))
    const { here, postponed } = await read_local_version({
      key,
      file,
      local: Boolean(local),
      report
    })
    if (postponed) return
    const there = remote.get(name) ?? null
    const was = saved[key]
    const tomb = tombstones.get(key)
    if (local && tomb?.side === 'mac') tombstones.delete(key)
    if (wins === 'mac') {
      await mac_wins({
        root,
        folder,
        store,
        prefix,
        key,
        name,
        file,
        on_mac: Boolean(local),
        here,
        there,
        was,
        trusted,
        local_names: new Set(local_of.keys()),
        next,
        tombstones,
        report
      })
      return
    }
    await both_way_name({
      root,
      folder,
      store,
      prefix,
      key,
      name,
      file,
      local: Boolean(local),
      here,
      there,
      was,
      tombstones,
      next,
      report
    })
  }
  const queue = names.values()
  const lane = async () => {
    for (const name of queue) await one_name(name)
  }
  await Promise.all(Array.from({ length: AT_ONCE }, lane))
}

/**
 * An active plan page missing on the Mac: an archive move or plan delete.
 * @param {string} root @param {string} key the store key
 */
export const gone_plan = async (root, key) => {
  const rel = key.replace(/^people\/[^/]+\//, '')
  if (!/^(?:vault|orgs\/[^/]+)\/Projects\//.test(rel)) return false
  if (!rel.endsWith('.md') || rel.includes('/Archive/')) return false
  return (await read_file(join(root, rel)).catch(() => null)) === null
}

/**
 * Which deletes an upload may make: a plan page missing on the Mac, or a file
 * the record knew before. A file the record never saw stays.
 * @param {{ store: any, root: string, phone: string, record: string, write?: boolean, keep_deletes?: boolean }} run
 */
export const trusted_target = async ({
  store,
  root,
  phone,
  record,
  write = false,
  keep_deletes = false
}) => {
  const saved = write ? await read_record(record) : {}
  const prefix = `people/${phone}/`
  const muted = write ? ['delete'] : ['put', 'delete']
  return new Proxy(store, {
    get: (inner, name) => {
      if (!muted.includes(String(name))) return Reflect.get(inner, name)
      if (name === 'delete')
        return async key => {
          if (!write) return
          if (await gone_plan(root, key)) return inner.delete(key)
          if (!keep_deletes) return inner.delete(key)
          const record_key = key.startsWith(prefix)
            ? key.slice(prefix.length)
            : key
          if (saved[record_key] !== undefined) return inner.delete(key)
        }
      return async () => {}
    }
  })
}

/**
 * z6: the Mac's whole `vault/` overwrites the store's: every change goes up
 * and every file the Mac lacks is deleted, record or not.
 * @param {{ root: string, store: any, phone: string, record: string }} run
 * @returns {Promise<{ pushed: string[], pulled: string[], deleted: string[], kept_both: string[], copies: Record<string, unknown>[], unchanged: string[], too_big: string[], postponed: string[] }>}
 */
export const trusted_sync = ({ root, store, phone, record }) =>
  with_lock(record, async () => {
    const saved = await read_record(record)
    const tombstones = await load_tombstones(tombstone_path(record))
    const next = { ...saved }
    /** @type {{ pushed: string[], pulled: string[], deleted: string[], kept_both: string[], copies: Record<string, unknown>[], unchanged: string[], too_big: string[], postponed: string[] }} */
    const report = {
      pushed: [],
      pulled: [],
      deleted: [],
      kept_both: [],
      copies: [],
      unchanged: [],
      too_big: [],
      postponed: []
    }
    await one_folder({
      root,
      store,
      base: `people/${phone}/`,
      folder: 'vault',
      wins: 'mac',
      trusted: true,
      saved,
      next,
      tombstones,
      report
    })
    const on_mac = await readdir(join(root, 'orgs'), { withFileTypes: true })
      .then(entries =>
        entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
      )
      .catch(() => /** @type {string[]} */ ([]))
    const member = await orgs_of(store, phone)
    const org_folders = on_mac
      .filter(name => member.includes(name))
      .flatMap(name => [
        `orgs/${name}/Projects`,
        `orgs/${name}/Archive/Projects`
      ])
    for (const folder of org_folders) {
      await one_folder({
        root,
        store,
        base: '',
        folder,
        wins: 'mac',
        trusted: true,
        saved,
        next,
        tombstones,
        report
      })
      await save_record(record, next)
      await save_tombstones(tombstone_path(record), tombstones)
    }
    await save_record(record, next)
    await save_tombstones(tombstone_path(record), tombstones)
    return report
  })

/**
 * One file up, guarded by the version the store holds. A session goes up as
 * its plain HTML.
 * @param {{ store: any, key: string, sync: string, file: string, there: string | null, report: { too_big: string[], postponed: string[] } }} run
 * @returns {Promise<string | null>} the version written, or null when it did not land
 */
const push = async ({ store, key, sync, file, there, report }) => {
  const bytes = await read_local(sync, file)
  if (bytes.byteLength > MAX_BYTES) {
    report.too_big.push(key)
    return null
  }
  try {
    await store.put(
      key,
      bytes,
      there === null ? { if_absent: true } : { if_version: there }
    )
  } catch (error) {
    if (error.code === 'conflict') {
      report.postponed.push(key)
      return null
    }
    throw error
  }
  await bump_after(store, key)
  return version_sync(bytes)
}

/**
 * The Mac's own folders with its lane in the store, then x3: each org folder it
 * is a member of, at `orgs/+name/`. `vault/` goes up only (z4); `quarantine/`
 * and org folders move both ways. Members pages stay in the store; the founder
 * edits them through sync.
 * With `folders`, only those move: `vault` alone is its top files,
 * `vault/X` is that folder whole, and `orgs/+name/dir` is that org folder's
 * own files. With no `folders`, everything moves, every org whole.
 * @param {{ root: string, store: any, phone: string, record: string, folders?: string[] }} run
 * @returns {Promise<{ pushed: string[], pulled: string[], deleted: string[], kept_both: string[], copies: Record<string, unknown>[], unchanged: string[], too_big: string[], postponed: string[] }>}
 */
export const two_way = ({ root, store, phone, record, folders }) =>
  with_lock(record, async () => {
    const base = `people/${phone}/`
    const record_read = new Date().toISOString()
    const saved = await read_record(record)
    const tombstones = await load_tombstones(tombstone_path(record))
    const next = { ...saved }
    const report = {
      pushed: [],
      pulled: [],
      deleted: [],
      kept_both: [],
      copies: [],
      unchanged: [],
      too_big: [],
      postponed: []
    }
    const own =
      folders?.filter(folder => !folder.startsWith('orgs/')) ?? TWO_WAY
    if (own.some(folder => folder === 'vault' || folder.startsWith('vault/')))
      await pull_archived_plans({
        root,
        store,
        base,
        saved,
        next,
        tombstones,
        report
      })
    const checkpoint = async () => {
      await save_record(record, next)
      await save_tombstones(tombstone_path(record), tombstones)
    }
    for (const folder of own) {
      await one_folder({
        root,
        store,
        base,
        folder,
        shallow: folders !== undefined && folder === 'vault',
        wins:
          folder === 'vault' || folder.startsWith('vault/') ? 'mac' : 'both',
        saved,
        next,
        tombstones,
        report
      })
      await checkpoint()
    }
    for (const name of OWN_FILES) {
      const file = join(root, name)
      const on_mac = (await local_paths(root, name)).length > 0
      await mac_wins({
        root,
        store,
        prefix: base,
        key: name,
        name,
        file,
        on_mac,
        here: on_mac ? await version_local(name, file) : null,
        there: await store.stat(`${base}${name}`),
        was: saved[name],
        next,
        tombstones,
        report
      })
    }
    const member = await orgs_of(store, phone)
    const org_folders = folders
      ? folders.filter(
          folder =>
            folder.startsWith('orgs/') && member.includes(folder.split('/')[1])
        )
      : member.map(name => `orgs/${name}`)
    for (const folder of org_folders) {
      await one_folder({
        root,
        store,
        base: '',
        folder,
        shallow: folders !== undefined,
        saved,
        next,
        tombstones,
        report
      })
      await checkpoint()
    }
    await save_record(record, next)
    await save_tombstones(tombstone_path(record), tombstones)
    await save_ledger(record, { record_read, ...report }, next)
    return report
  })
