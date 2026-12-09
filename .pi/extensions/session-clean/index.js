/**
 * Session clean: a session is cleaned where pi writes it, so one copy exists
 * and a secret never leaves the Mac. After a turn that grew the session file,
 * known secrets and key shapes become `[secret]`. Outside contacts stay until
 * a session is shared, which `clean_text` handles.
 *
 * The clean runs in its own process: a page is decompressed, rewritten, and
 * compressed again, which grows with the session and must never hold pi's
 * event loop. One clean runs at a time; a turn that lands during one is
 * cleaned next.
 *
 * Public extension API only; no change to Pi itself.
 */
import { spawn } from 'node:child_process'
import { statSync as stat } from 'node:fs'
import { harness_root } from '../../bin/lib/harness-settings.js'

const CLEAN = new URL('./clean.js', import.meta.url).pathname
/** The longest a clean may run before it is stopped. */
export const CLEAN_LIMIT_MS = 60 * 1000

const size_of = path => stat(path, { throwIfNoEntry: false })?.size ?? -1

/**
 * Clean one page in a child process.
 * @param {string} file
 * @param {string} root the harness root whose secrets are known
 * @param {typeof spawn} [start]
 * @returns {Promise<number | null>} the exit code, or null when stopped at the limit
 */
export const clean_in_child = (file, root, start = spawn) =>
  new Promise(resolve => {
    const child = start(process.execPath, [CLEAN, file, root], { stdio: 'ignore' })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve(null)
    }, CLEAN_LIMIT_MS)
    timer.unref()
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('exit', code => {
      clearTimeout(timer)
      resolve(code)
    })
  })

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
const session_clean = (pi, { root = harness_root() ?? process.cwd() } = {}) => {
  const state = { file: null, size: -1, pending: false, running: false }

  const clean = async ctx => {
    const file = ctx.sessionManager.getSessionFile?.()
    if (!file?.endsWith('.gz')) return
    if (file !== state.file) {
      state.file = file
      state.size = -1
    }
    if (size_of(file) === state.size) return
    if (state.running) {
      state.pending = true
      return
    }
    state.running = true
    try {
      do {
        state.pending = false
        await clean_in_child(file, root)
        state.size = size_of(file)
      } while (state.pending)
    } finally {
      state.running = false
    }
  }

  pi.on('session_start', () => {
    state.file = null
    state.size = -1
    state.pending = false
  })

  pi.on('turn_end', (_event, ctx) => clean(ctx))

  pi.on('session_shutdown', (_event, ctx) => clean(ctx))
}

export default session_clean
