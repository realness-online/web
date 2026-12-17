#!/usr/bin/env node
import {
  existsSync as exists_sync,
  lstatSync as lstat_sync,
  readFileSync as read_file_sync,
  readdirSync as readdir_sync,
  rmSync as rm_sync,
  statSync as stat_sync
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'

const ARTIFACTS = join(dirname(dirname(dirname(dirname(file_url_to_path(import.meta.url))))), 'artifacts')
const ROOT = process.env.ARTIFACTS_ROOT ? resolve(process.env.ARTIFACTS_ROOT) : ARTIFACTS
if (ROOT !== ARTIFACTS && !ROOT.startsWith(ARTIFACTS + sep)) {
  console.error(`ARTIFACTS_ROOT must be inside ${ARTIFACTS}`)
  process.exit(2)
}
const args = process.argv.slice(2)
const apply = args.includes('--apply')
const all = args.includes('--all')
const quiet = args.includes('--quiet')
const age_at = args.indexOf('--age-minutes')
const grace_ms = (age_at >= 0 ? Number(args[age_at + 1]) : 60) * 60_000
const cap_at = args.indexOf('--cap-mb')
const cap = (cap_at >= 0 ? Number(args[cap_at + 1]) : 2000) * 1_000_000
const stale_at = args.indexOf('--stale-days')
const stale_ms = (stale_at >= 0 ? Number(args[stale_at + 1]) : 7) * 86_400_000
const cap_age_at = args.indexOf('--cap-age-hours')
const cap_age_ms = (cap_age_at >= 0 ? Number(args[cap_age_at + 1]) : 24) * 3_600_000

const twin = /^(.*)-(\d{4})(\.[^.]*)?$/
const leftover_file = /^pi-bash-.*\.log$|\.tar\.gz$/
const leftover_dir = /^node-compile-cache$/

const sizes = new Map()
const size_of = path => {
  if (sizes.has(path)) return sizes.get(path)
  const stat = lstat_sync(path)
  let bytes = stat.size
  if (stat.isDirectory()) {
    bytes = 0
    for (const entry of readdir_sync(path, { withFileTypes: true })) bytes += size_of(join(path, entry.name))
  }
  sizes.set(path, bytes)
  return bytes
}

/** Take pruned bytes off every cached folder above `path`, so later sizes need no second walk. */
const forget = (path, bytes) => {
  sizes.delete(path)
  for (let dir = dirname(path); dir.startsWith(ROOT); dir = dirname(dir)) {
    if (sizes.has(dir)) sizes.set(dir, sizes.get(dir) - bytes)
    if (dir === ROOT) break
  }
}

/** A `.live` file names the pid of the tool using its folder. */
const live = dir => {
  const marker = join(dir, '.live')
  if (!exists_sync(marker)) return false
  const pid = Number(read_file_sync(marker, 'utf8').trim())
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** A `.keep` file marks a folder that is never pruned. */
const kept = dir => exists_sync(join(dir, '.keep'))

const contains_live = dir =>
  live(dir) ||
  kept(dir) ||
  readdir_sync(dir, { withFileTypes: true }).some(entry => entry.isDirectory() && contains_live(join(dir, entry.name)))

const newest = (path, after = 0) => {
  const stat = lstat_sync(path)
  if (stat.mtimeMs >= after || !stat.isDirectory()) return stat.mtimeMs
  let latest = stat.mtimeMs
  for (const entry of readdir_sync(path, { withFileTypes: true })) {
    latest = Math.max(latest, newest(join(path, entry.name), after))
    if (latest >= after) break
  }
  return latest
}

/** Walk artifacts/, collecting whole directories and leaf files to judge. */
const collect = (dir, dirs, files, stale) => {
  for (const entry of readdir_sync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (live(path) || kept(path) || exists_sync(join(path, '.git'))) continue
      if (dir === ROOT && Date.now() - newest(path, Date.now() - stale_ms) >= stale_ms && !contains_live(path))
        stale.push(path)
      else if (leftover_dir.test(entry.name) && !contains_live(path)) dirs.push(path)
      else if (entry.name === 'node_modules' && !contains_live(path)) dirs.push(path)
      else if (entry.name === 'dist' && exists_sync(join(dir, 'package.json')) && !contains_live(path)) dirs.push(path)
      else collect(path, dirs, files, stale)
    } else if (entry.isFile()) {
      if (entry.name === '.DS_Store' || leftover_file.test(entry.name)) dirs.push(path)
      else files.push(path)
    }
  }
}

/** A higher numbered twin whose lower number sits beside it at the same size. */
const twin_of = path => {
  const match = twin.exec(path)
  if (!match) return null
  const [, stem, number, ext = ''] = match
  const lower = `${stem}-${String(Number(number) - 1).padStart(4, '0')}${ext}`
  if (!exists_sync(lower) || !lstat_sync(lower).isFile()) return null
  return stat_sync(lower).size === stat_sync(path).size ? lower : null
}

const items = []
const seen = new Set()
const add = (path, why) => {
  if (seen.has(path)) return
  seen.add(path)
  const stat = lstat_sync(path)
  const bytes = size_of(path)
  if (!all && Date.now() - stat.mtimeMs < grace_ms) return
  items.push({ path, why, bytes })
}

const dirs = []
const files = []
const stale = []
if (exists_sync(ROOT) && !live(ROOT)) collect(ROOT, dirs, files, stale)
for (const path of stale) add(path, `untouched ${stale_ms / 86_400_000} days`)
for (const path of dirs) add(path, 'regenerable')
for (const path of files) {
  const lower = twin_of(path)
  if (lower) add(path, `twin of ${relative(ROOT, lower)}`)
}

let over = (exists_sync(ROOT) ? size_of(ROOT) : 0) - items.reduce((sum, item) => sum + item.bytes, 0) - cap
if (over > 0) {
  const oldest = files
    .filter(path => !seen.has(path))
    .map(path => ({ path, mtime: lstat_sync(path).mtimeMs }))
    .filter(file => all || Date.now() - file.mtime >= Math.max(grace_ms, cap_age_ms))
    .sort((a, b) => a.mtime - b.mtime)
  for (const { path } of oldest) {
    if (over <= 0) break
    seen.add(path)
    const bytes = lstat_sync(path).size
    items.push({ path, why: `oldest over ${cap / 1_000_000} MB cap`, bytes })
    over -= bytes
  }
}

const total = items.reduce((sum, item) => sum + item.bytes, 0)
if (!quiet) {
  for (const item of items.sort((a, b) => b.bytes - a.bytes)) {
    console.log(`${apply ? 'prune' : 'would prune'} ${relative(ROOT, item.path)} (${item.why}, ${item.bytes} bytes)`)
  }
}
if (apply)
  for (const item of items) {
    rm_sync(item.path, { recursive: true, force: true })
    forget(item.path, item.bytes)
  }
console.log(`${apply ? 'pruned' : 'would prune'} ${items.length} item(s), freed ${total} bytes`)
const remaining = exists_sync(ROOT) ? size_of(ROOT) : 0
console.log(`artifacts size: ${remaining} bytes`)
if (remaining > cap) {
  const biggest = readdir_sync(ROOT)
    .map(name => ({ name, bytes: size_of(join(ROOT, name)) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 3)
    .map(({ name, bytes }) => `${name} ${(bytes / 1_000_000).toFixed(0)} MB`)
    .join(', ')
  console.log(
    `warning: artifacts exceed ${cap / 1_000_000} MB (${(remaining / 1_000_000).toFixed(1)} MB); biggest: ${biggest}`
  )
}
