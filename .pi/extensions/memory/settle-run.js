/**
 * Runs one memory index pass in a child process, so a session read or a graph
 * rebuild never holds pi's event loop. Calls made while one runs share it.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SETTLE = fileURLToPath(new URL('./settle.js', import.meta.url))
/** The longest a settle may run before it is stopped. */
const SETTLE_LIMIT_MS = 2 * 60 * 1000

/**
 * Run one index pass in its own process, so a session read or a graph rebuild
 * never holds pi's event loop. Calls made while one runs share it.
 * @param {{ full?: boolean, json?: boolean, sessions_only?: boolean }} [options]
 * @param {typeof spawn} [start]
 * @returns {Promise<{ code: number | null, out: string }>} the exit code, null when stopped at the limit
 */
export const settle = ({ full = false, json = false, sessions_only = false } = {}, start = spawn) => {
  if (settling) return settling.promise
  const args = [
    SETTLE,
    ...(full ? ['--full'] : []),
    ...(json ? ['--json'] : []),
    ...(sessions_only ? ['--sessions-only'] : [])
  ]
  let child
  let out = ''
  const promise = new Promise(resolve => {
    child = start(process.execPath, args, { stdio: json ? ['ignore', 'pipe', 'ignore'] : 'ignore' })
    child.stdout?.on('data', chunk => {
      out += chunk
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve({ code: null, out })
    }, SETTLE_LIMIT_MS)
    timer.unref()
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: null, out })
    })
    child.on('exit', code => {
      clearTimeout(timer)
      resolve({ code, out })
    })
  }).finally(() => {
    settling = null
  })
  settling = { child, promise }
  return promise
}
/** @type {{ child: import('node:child_process').ChildProcess; promise: Promise<{ code: number | null, out: string }> } | null} */
let settling = null

/** Stop the settle this session started, so it never outlives pi. */
export const stop_settle = () => {
  settling?.child.kill('SIGKILL')
}
