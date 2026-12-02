/**
 * `realness job <scout>`: put one waiting scout job on the vault's jobs page,
 * where the Mac's link picks it up.
 */
import { existsSync as exists_sync, mkdirSync as mkdir_sync } from 'node:fs'
import {
  readFile as read_file,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { find_root } from '#root/src/harness/harness.js'
import { with_waiting_job } from '#root/src/link/jobs.js'

const USAGE = 'usage: realness job <scout>'

/** The vault's jobs page: this machine's vault, or the one an actor mounts. */
const jobs_path = (root, env = process.env) => {
  const vault =
    env.REALNESS_VAULT ??
    (exists_sync('/realness/vault') ? '/realness/vault' : join(root, 'vault'))
  return join(vault, 'Jobs', 'jobs.html')
}

/**
 * @param {string[]} args
 * @param {{ stdout?: NodeJS.WritableStream, root?: string, now?: () => number, path?: string }} [options]
 */
export const run_job = async (
  args,
  {
    stdout = process.stdout,
    root = find_root(),
    now = Date.now,
    path = jobs_path(root)
  } = {}
) => {
  const name = args.join(' ').trim()
  if (!name) throw new Error(USAGE)
  const html = await read_file(path, 'utf8').catch(() => null)
  const job = {
    id: `job-${now()}`,
    kind: 'scout',
    name,
    asked: new Date(now()).toISOString()
  }
  mkdir_sync(dirname(path), { recursive: true })
  await write_file(path, with_waiting_job(html, job))
  stdout.write(`job ${job.id}: ${name} waiting\n`)
  return 0
}
