/**
 * `realness link`: on the Mac, take the jobs realness.online asks for, once a
 * minute, while the local halo is up.
 */
import { readFile as read_file } from 'node:fs/promises'
import { HTTP } from '#root/lib/http.js'
import { client } from '#root/src/files/client.js'
import { local_owner, sync_target } from '#root/src/files/target.js'
import { find_root } from '#root/src/harness/harness.js'
import { halo_runner } from '#root/src/link/halo.js'
import { JOBS_PAGE } from '#root/src/link/jobs.js'
import { make_link } from '#root/src/link/link.js'
import { take_jobs } from '#root/src/link/take.js'
import { halo_pass_secret } from '#root/src/sign-on/node/halo-secret.js'
import { issue_halo_pass } from '#root/src/sign-on/node/halo-pass.js'
import { local_settings } from '#root/src/settings/environments.js'
import { secret_path } from '#root/src/settings/secrets.js'
import { local_request } from './local-stack.js'

/** The local halo's address; the link only ever calls it. */
const HALO_URL = `http://127.0.0.1:${local_settings.api_port}`

/** Whether the local halo answers its health check; never starts it. */
const halo_up = async () =>
  (await local_request(`${HALO_URL}/v1/health`))?.status === HTTP.OK

/**
 * The pass the halo checks: the Mac's own secret, so the halo sees the Mac's
 * sign-in and its rights. A pass expires, so each job signs its own.
 * @param {string} phone
 */
const pass_for = async phone =>
  issue_halo_pass(
    { phone },
    (await read_file(secret_path('halo-pass-secret'), 'utf8')).trim() ||
      halo_pass_secret()
  )

/**
 * The Mac's own sync, signed in as its owner; a test passes its own store.
 * @param {string} phone
 */
const own_store = async phone => {
  const { url, get_token } = await sync_target()
  return client({ url, token: get_token, phone })
}

/**
 * @param {string[]} args
 * @param {{ stdout?: NodeJS.WritableStream, root?: string, phone?: string, store?: any, up?: () => Promise<boolean>, sign?: (phone: string) => Promise<string>, run?: (job: import('#root/src/link/jobs.js').Job) => Promise<{ code: number, said: string }>, every?: number, signal?: AbortSignal }} [options]
 */
export const run_link = async (
  args,
  {
    stdout = process.stdout,
    root = find_root(),
    phone = local_owner(root),
    store,
    up = halo_up,
    sign = pass_for,
    run,
    every,
    signal
  } = {}
) => {
  const own = store ?? (await own_store(phone))
  const link = make_link({
    ...(every && { every }),
    halo_up: up,
    read_page: async () => {
      try {
        return (await own.cat(JOBS_PAGE)).toString('utf8')
      } catch (error) {
        if (error.status === HTTP.NOT_FOUND) return null
        throw error
      }
    },
    take: async jobs => {
      const pass = await sign(phone)
      const take = take_jobs({
        store: own,
        run: run ?? halo_runner({ url: HALO_URL, pass: () => pass })
      })
      for (const job of jobs) stdout.write(`link: ${job.kind} ${job.name}\n`)
      await take(jobs)
    }
  })
  link.start(line => stdout.write(`${line}\n`))
  await new Promise(done => {
    const finish = () => {
      process.removeListener('SIGTERM', finish)
      process.removeListener('SIGINT', finish)
      signal?.removeEventListener('abort', finish)
      done(undefined)
    }
    process.once('SIGTERM', finish)
    process.once('SIGINT', finish)
    signal?.addEventListener('abort', finish, { once: true })
    if (signal?.aborted) finish()
  })
  link.stop()
  return 0
}
