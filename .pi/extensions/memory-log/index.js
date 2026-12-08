/**
 * Memory log: once a minute, one line in `artifacts/memory/memory.log` with
 * free memory and the memory Ghostty, pi, and node hold. Several pi windows
 * share the log; a window writes only when the last line is a minute old.
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
import { execFile } from 'node:child_process'
import { appendFile as append_file, mkdir, stat } from 'node:fs/promises'
import { freemem, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const LOG = join(file_url_to_path(new URL('../../..', import.meta.url)), 'artifacts/memory/memory.log')
export const MINUTE = 60_000
const MB = 1024 * 1024
const KB_PER_MB = 1024
export const GROUPS = ['ghostty', 'pi', 'node']

/**
 * Megabytes each group holds, from `ps -axo rss=,comm=` output.
 * @param {string} listing
 */
export const group_sizes = listing => {
  /** @type {Record<string, number>} */
  const sizes = Object.fromEntries(GROUPS.map(name => [name, 0]))
  for (const line of listing.split('\n')) {
    const [, rss, command] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? []
    const name = command?.split('/').at(-1)?.toLowerCase()
    if (name && name in sizes) sizes[name] += Number(rss) / KB_PER_MB
  }
  return sizes
}

/**
 * One log line.
 * @param {Date} at
 * @param {{ free: number, total: number }} memory megabytes
 * @param {Record<string, number>} sizes megabytes
 */
export const log_line = (at, { free, total }, sizes) =>
  [
    at.toISOString(),
    `free=${Math.round(free)}/${Math.round(total)}MB`,
    ...Object.entries(sizes).map(([name, mb]) => `${name}=${Math.round(mb)}MB`)
  ].join(' ') + '\n'

/**
 * Whether the log is due: missing, or last written a minute ago or more.
 * @param {string} file
 * @param {number} now
 */
export const due = async (file, now) => {
  const info = await stat(file).catch(() => null)
  return !info || now - info.mtimeMs >= MINUTE - 1000
}

/** @param {string} file */
export const write_once = async (file = LOG) => {
  if (!(await due(file, Date.now()))) return
  const { stdout } = await run('ps', ['-axo', 'rss=,comm='])
  await mkdir(dirname(file), { recursive: true })
  await append_file(file, log_line(new Date(), { free: freemem() / MB, total: totalmem() / MB }, group_sizes(stdout)))
}

export default /** @param {ExtensionAPI} pi */ pi => {
  /** @type {NodeJS.Timeout | null} */
  let timer = null
  pi.on('session_start', () => {
    if (timer) return
    write_once().catch(() => {})
    timer = setInterval(() => write_once().catch(() => {}), MINUTE)
    timer.unref()
  })
  pi.on('session_shutdown', () => {
    if (timer) clearInterval(timer)
    timer = null
  })
}
