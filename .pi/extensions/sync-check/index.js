/**
 * w1: each turn starts a read of the person's cloud hash page, and on a change
 * the Mac's door pulls only the folders whose hash moved, beside the agent. One
 * check runs at a time. The footer says when a sync starts and when it ends.
 * w2: the next turn starts with one line saying what arrived and what waits.
 * After each turn settles, the Mac's new and changed vault files go up; deletes wait for a hand run.
 * Pause: add `-../extensions/sync-check/index.js` to `extensions` in
 * `.pi/agent/settings.json`, then `/reload`. See the vault skill, Pause sync.
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
/** @typedef {{ setStatus: (key: string, text: string | undefined) => void, notify: (text: string, kind: string) => void }} Ui */
import { execFile } from 'node:child_process'
import { existsSync as exists_sync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** A box runs pi without the product; the vault sync runs on the Mac. */
const IN_ACTOR = exists_sync('/etc/realness/started')
const turn_at = async (/** @type {any} */ options) => (await import('realness/files/sync-check')).turn_at(options)

const KEY = 'sync'
const APP = fileURLToPath(new URL('../../../apps/realness/', import.meta.url))

/** The Mac vault's new and changed files go up to production; nothing is deleted. */
export const upload_vault = () =>
  new Promise((resolve, reject) =>
    execFile(
      process.execPath,
      ['server/sync/bin/trusted-sync.js', '--write', '--keep-deletes'],
      { cwd: APP },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  )

/** The folder names a person reads: `vault/Projects` is Projects. */
export const start_line = (/** @type {string[]} */ folders) =>
  `Sync: pulling ${folders.map(name => name.replace(/^vault\//, '')).join(', ')}`

export const sync_check = (/** @type {ExtensionAPI} */ pi, { turn = turn_at, upload = upload_vault } = {}) => {
  /** @type {{ running: Promise<unknown> | null, uploading: Promise<unknown> | null, line: string | null, ui: Ui | null }} */
  const state = { running: null, uploading: null, line: null, ui: null }

  const finish = (/** @type {string | null} */ line) => {
    if (line) state.line = line
    state.ui?.setStatus(KEY, undefined)
    if (line) state.ui?.notify(line, line.startsWith('Sync failed') ? 'error' : 'info')
  }

  const start = () => {
    state.running = turn({ on_start: folders => state.ui?.setStatus(KEY, start_line(folders)) })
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
    state.uploading = upload()
      .catch(error => state.ui?.notify(`Upload failed: ${error.message}`, 'error'))
      .finally(() => (state.uploading = null))
  })

  pi.on('session_shutdown', async () => {
    state.ui = null
  })
}

export default (/** @type {ExtensionAPI} */ pi) => {
  if (!IN_ACTOR) sync_check(pi)
}
