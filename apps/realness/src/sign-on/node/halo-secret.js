import {
  existsSync as exists_sync,
  readFileSync as read_file_sync
} from 'node:fs'
import { secret_path } from '#root/src/settings/secrets.js'

/**
 * The halo pass secret: the environment's, else on a dev server the local
 * stack's secret file, so a sync started by hand accepts the local halo.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ dev?: boolean, file?: string }} [options]
 */
export const halo_pass_secret = (
  env = process.env,
  { dev = false, file = secret_path('halo-pass-secret') } = {}
) => {
  if (env.HALO_PASS_SECRET) return env.HALO_PASS_SECRET
  if (dev && exists_sync(file))
    return read_file_sync(file, 'utf8').trim() || undefined
  return undefined
}
