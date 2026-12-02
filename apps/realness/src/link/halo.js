import { HTTP } from '#root/lib/http.js'

/** A scout name a box may be handed: one argv word, no flag. */
const SCOUT_NAME = /^[\w][\w /.-]{0,120}$/
const RUN_SECONDS = 900

/**
 * Run one scout job in the owner's box on the local halo, through the halo's
 * own exec call. The halo wakes the box; the box's scout runner writes the
 * finds into the vault.
 * @param {{ url: string, pass: () => string, fetcher?: typeof fetch }} options
 * @returns {(job: import('./jobs.js').Job) => Promise<{ code: number, said: string }>}
 */
export const halo_runner =
  ({ url, pass, fetcher = fetch }) =>
  async job => {
    if (job.kind !== 'scout') throw new Error(`no such job kind: ${job.kind}`)
    if (!SCOUT_NAME.test(job.name))
      throw new Error(`not a scout name: ${job.name}`)
    const call = async (path, body) => {
      const reply = await fetcher(`${url}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${pass()}`,
          ...(body && { 'content-type': 'application/json' })
        },
        ...(body && { body: JSON.stringify(body) })
      })
      if (reply.status !== HTTP.OK)
        throw new Error(`halo ${path}: ${reply.status}`)
      return reply.json()
    }
    const { actors = [] } = await call('/v1/actors')
    const box =
      actors.find(actor => actor.state === 'running') ?? actors[0] ?? null
    if (!box) throw new Error('no box to run scouts in')
    const result = await call(`/v1/actors/${box.id}/exec`, {
      argv: ['/usr/local/bin/realness-scouts', job.name],
      cwd: '/',
      timeout: RUN_SECONDS
    })
    const said =
      Buffer.from(`${result.stdout_b64 ?? ''}`, 'base64').toString('utf8') +
      Buffer.from(`${result.stderr_b64 ?? ''}`, 'base64').toString('utf8')
    return {
      code: result.exit_code ?? 0,
      said: said.trim().split('\n').at(-1) ?? ''
    }
  }
