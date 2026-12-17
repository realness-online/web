/**
 * Artifacts Prune Extension
 *
 * Pruning runs on two events: a session starting, and
 * `.pi/bin/hooks/post-commit` after each commit. Both run
 * `.pi/bin/harness/artifacts-prune.js --apply`. Once a run settles, this says
 * when `artifacts/` is over its cap.
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
const run = promisify(execFile)
/**
 * @param {string} cwd
 * @returns {string | null}
 */
const findHarnessRoot = cwd => {
  let dir = resolve(cwd)
  while (true) {
    if (existsSync(join(dir, '.pi', 'bin')) && existsSync(join(dir, 'work'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * What a dry run reports: items it would remove, their bytes, and a cap warning.
 * @param {string} stdout
 * @returns {{ items: number, bytes: number, warning: string | null }}
 */
export const read_report = stdout => {
  const counted = /prune (\d+) item\(s\), freed (\d+) bytes/.exec(stdout)
  return {
    items: counted ? Number(counted[1]) : 0,
    bytes: counted ? Number(counted[2]) : 0,
    warning: /^warning: (.+)$/m.exec(stdout)?.[1] ?? null
  }
}

/**
 * Start the prune; the session handler does not wait for it, so startup never waits on a walk of `artifacts/`.
 * @param {string} cwd
 * @param {typeof run} [runner]
 */
export const start_prune = (cwd, runner = run) => {
  const root = findHarnessRoot(cwd)
  if (!root) return
  const script = join(root, '.pi/bin/harness/artifacts-prune.js')
  if (!existsSync(script)) return
  return runner(process.execPath, [script, '--apply', '--quiet'], { cwd: root, timeout: 60_000 }).catch(() => {})
}

/**
 * Dry-run the prune and say when `artifacts/` is over its cap. Resolves true once it has said so.
 * @param {string} cwd
 * @param {(text: string, level: 'warning') => void} notify
 * @param {typeof run} [runner]
 * @returns {Promise<boolean>}
 */
export const check_cap = async (cwd, notify, runner = run) => {
  const root = findHarnessRoot(cwd)
  if (!root) return false
  const script = join(root, '.pi/bin/harness/artifacts-prune.js')
  if (!existsSync(script)) return false
  try {
    const { stdout } = await runner(process.execPath, [script, '--quiet'], { cwd: root, timeout: 60_000 })
    const { items, bytes, warning } = read_report(stdout)
    if (!items && !warning) return false
    notify(
      `${warning ?? 'artifacts/ is over its cap'}; next session prunes ${items} file(s), ${(bytes / 1_048_576).toFixed(1)} MiB`,
      'warning'
    )
    return true
  } catch {
    return false
  }
}

export default /** @param {ExtensionAPI} pi */ pi => {
  let told = false
  /** @type {Promise<boolean> | null} */
  let checking = null
  pi.on('session_start', (_event, ctx) => {
    void start_prune(ctx.cwd)
  })
  pi.on('agent_settled', (_event, ctx) => {
    if (told || checking || !ctx.hasUI) return
    checking = check_cap(ctx.cwd, ctx.ui.notify.bind(ctx.ui))
      .then(said => (told ||= said))
      .finally(() => (checking = null))
  })
}
