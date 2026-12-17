import { same_code } from '#root/lib/code-stamp.js'

/**
 * Which actor runtime the local halo should run: `box` unless the shell asks
 * for `firecracker`. dev-stack.sh reads the same RUNTIME and defaults to box.
 */
/** @typedef {'box' | 'firecracker'} Runtime */
/** @type {readonly Runtime[]} */
const RUNTIMES = ['box', 'firecracker']

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Runtime}
 */
export const local_runtime = (env = process.env) => {
  const asked = env.HALO_RUNTIME ?? env.RUNTIME
  return RUNTIMES.find(runtime => runtime === asked) ?? 'box'
}

/**
 * A halo built before health reported its runtime counts as a mismatch.
 * @param {{ runtime?: string } | null | undefined} health
 * @param {NodeJS.ProcessEnv} [env]
 */
export const runtime_matches = (health, env = process.env) =>
  health?.runtime === local_runtime(env)

/**
 * Whether a running halo can be kept: the asked runtime, and an image that
 * holds the Mac's actor code.
 * @param {{ runtime?: string, seed?: { code?: string | null } } | null | undefined} health
 * @param {string} mac the Mac's actor label
 * @param {NodeJS.ProcessEnv} [env]
 */
export const halo_current = (health, mac, env = process.env) =>
  runtime_matches(health, env) && same_code(health?.seed?.code ?? null, mac)
