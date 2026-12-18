/**
 * Light fetch (h4, w1): on a light VM, reading, writing, or editing a file
 * left in storage fetches it first, so the tool sees the real bytes and sync
 * keeps the edit. Inert outside a VM, and on any VM that skipped nothing.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { is_actor, state_path } from '../../bin/lib/harness-settings.js'

const PATH_TOOLS = new Set(['read', 'write', 'edit'])
const run = promisify(execFile)

/** The harness path a read names, or null when it falls outside the harness. */
export const harness_path = (root, cwd, path) => {
  const full = resolve(cwd, path.replace(/^@/, ''))
  const inside = relative(root, full)
  return !inside || inside.startsWith('..') || isAbsolute(inside) ? null : inside.split('\\').join('/')
}

export const skipped_list = state => {
  const file = join(state, 'light.json')
  return existsSync(file) ? new Set(JSON.parse(readFileSync(file, 'utf8')).skipped ?? []) : new Set()
}

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
const light_fetch = (
  pi,
  {
    actor = is_actor(),
    root = '/realness',
    state = join(root, state_path(root)),
    fetch_file = path => run('realness', ['fetch', path], { timeout: 120_000 })
  } = {}
) => {
  if (!actor) return

  pi.on('tool_call', async (event, ctx) => {
    if (!PATH_TOOLS.has(event.toolName) || typeof event.input?.path !== 'string') return
    const path = harness_path(root, ctx.cwd, event.input.path)
    if (!path || !skipped_list(state).has(path)) return
    try {
      await fetch_file(path)
    } catch (error) {
      return {
        block: true,
        reason: `${path} is in storage and could not be fetched: ${error.message}`
      }
    }
    if (!existsSync(join(root, path)))
      return { block: true, reason: `${path} is in storage; fetching it did not bring it here` }
  })
}

export default light_fetch
