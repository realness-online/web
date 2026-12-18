/**
 * w1: each turn starts a read of the person's cloud hash page, and on a change
 * the Mac's door pulls only the folders whose hash moved, in its own process
 * with a time limit, so sync never holds pi. One check runs at a time. The footer says when a sync starts and when it ends.
 * w2: the next turn starts with one line saying what arrived and what waits.
 * After each turn settles, the Mac's new and changed vault files go up; deletes wait for a hand run.
 * Pause: add `-../extensions/sync-check/index.js` to `extensions` in
 * `.pi/agent/settings.json`, then `/reload`. See the vault skill, Pause sync.
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
/** @typedef {{ setStatus: (key: string, text: string | undefined) => void, notify: (text: string, kind: string) => void }} Ui */
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { is_actor } from '../../bin/lib/harness-settings.js'

/** A box runs pi without the product; the vault sync runs on the Mac. */
const IN_ACTOR = is_actor()

const KEY = 'sync'
const APP = fileURLToPath(new URL('../../../apps/realness/', import.meta.url))
const TURN_SCRIPT = fileURLToPath(new URL('./turn.js', import.meta.url))

/** The longest a check may run before it is stopped. */
export const TURN_LIMIT_MS = 2 * 60 * 1000
/** The longest an upload may run before it is stopped. */
export const UPLOAD_LIMIT_MS = 5 * 60 * 1000

/** Children still running, stopped when the session ends. */
const children = new Set()

/** Stop every sync child this session started. */
export const stop_children = () => {
  for (const child of children) child.kill('SIGKILL')
  children.clear()
}

/**
 * Run the check in its own process; stop it at the limit. A slow or heavy
 * check then costs pi nothing: its reads and pulls run in another event loop.
 * @param {{ on_start?: (folders: string[]) => unknown }} options
 * @param {{ script?: string, limit_ms?: number }} [run]
 * @returns {Promise<string | null>}
 */
export const turn_child = ({ on_start }, { script = TURN_SCRIPT, limit_ms = TURN_LIMIT_MS } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] })
    children.add(child)
    let line = null
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), limit_ms)
    child.stdout.on('data', chunk => {
      out += chunk
      const lines = out.split('\n')
      out = lines.pop() ?? ''
      for (const text of lines) {
        const event = JSON.parse(text)
        if (event.start) on_start?.(event.start)
        if ('line' in event) line = event.line
      }
    })
    child.stderr.on('data', chunk => (err += chunk))
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      children.delete(child)
      if (signal) reject(new Error(`stopped after ${Math.round(limit_ms / 1000)}s`))
      else if (code) reject(new Error(err.match(/^\w*Error: (.*)$/m)?.[1] ?? `exit ${code}`))
      else resolve(line)
    })
  })

/** The Mac vault's new and changed files go up to production; nothing is deleted. */
export const upload_vault = () =>
  new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ['server/sync/bin/trusted-sync.js', '--write', '--keep-deletes'],
      { cwd: APP, timeout: UPLOAD_LIMIT_MS, killSignal: 'SIGKILL' },
      (error, stdout) => {
        children.delete(child)
        if (error) reject(error)
        else resolve(stdout)
      }
    )
    children.add(child)
  })

/** The folder names a person reads: `vault/Projects` is Projects. */
export const start_line = (/** @type {string[]} */ folders) =>
  `Sync: pulling ${folders.map(name => name.replace(/^vault\//, '')).join(', ')}`

export const sync_check = (/** @type {ExtensionAPI} */ pi, { turn = turn_child, upload = upload_vault } = {}) => {
  /** @type {{ running: Promise<unknown> | null, uploading: Promise<unknown> | null, line: string | null, ui: Ui | null }} */
  const state = { running: null, uploading: null, line: null, ui: null }

  const finish = (/** @type {string | null} */ line) => {
    if (line) state.line = line
    state.ui?.setStatus(KEY, undefined)
    if (line) state.ui?.notify(line, line.startsWith('Sync failed') ? 'error' : 'info')
  }

  const start = () => {
    state.running = (async () => {
      await state.uploading?.catch(() => {})
      return turn({ on_start: folders => state.ui?.setStatus(KEY, start_line(folders)) })
    })()
      .then(finish)
      .catch(error => finish(`Sync failed: ${error.message}`))
      .finally(() => (state.running = null))
  }

  pi.on('before_agent_start', async (_event, ctx) => {
    state.ui = ctx?.hasUI ? ctx.ui : null
    const line = state.line
    state.line = null
    if (!state.running) start()
    if (!line) return
    return {
      message: { customType: 'sync-check', content: line, display: false }
    }
  })

  pi.on('agent_settled', async () => {
    if (state.uploading) return
    const checked = state.running
    const start_upload = () => {
      state.uploading = upload()
        .catch(error => state.ui?.notify(`Upload failed: ${error.message}`, 'error'))
        .finally(() => (state.uploading = null))
      return state.uploading
    }
    state.uploading = checked
      ? Promise.resolve(checked)
          .catch(() => {})
          .then(start_upload)
      : start_upload()
  })

  pi.on('session_shutdown', async () => {
    state.ui = null
    stop_children()
  })
}

export default (/** @type {ExtensionAPI} */ pi) => {
  if (!IN_ACTOR) sync_check(pi)
}
