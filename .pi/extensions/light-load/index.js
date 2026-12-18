/**
 * Light load (l3): a light VM leaves most files in storage. This extension
 * gives Pi a `load` tool for a folder it needs, and a short note at session
 * start naming loaded folders and saying the rest is in storage.
 * Inert outside a VM, and on any VM that skipped nothing and loaded nothing.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { is_actor, state_path } from '../../bin/lib/harness-settings.js'

const run = promisify(execFile)
const FILE = 'light.json'
const MAX_BUFFER = 1024 * 1024

export const harness_path = (root, cwd, path) => {
  const full = resolve(cwd, path.replace(/^@/, ''))
  const inside = relative(root, full)
  return !inside || inside.startsWith('..') || isAbsolute(inside) ? null : inside.split('\\').join('/')
}

export const light_state = state => {
  const file = join(state, FILE)
  if (!existsSync(file)) return { skipped: [], loaded: [] }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  return { skipped: data.skipped ?? [], loaded: data.loaded ?? [] }
}

export const start_note = state => {
  const { skipped, loaded } = light_state(state)
  if (!skipped.length && !loaded.length) return null
  const folders = loaded.length ? [...loaded].sort().join(', ') : 'none'
  const rest = skipped.length
    ? 'The rest is in storage. Call load <folder> before searching or editing it.'
    : 'All files are here.'
  return `Loaded folders: ${folders}. ${rest}`
}

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
const light_load = (
  pi,
  {
    actor = is_actor(),
    root = '/realness',
    state = join(root, state_path(root)),
    load_folder = folder =>
      run('realness', ['load', folder], {
        timeout: 120_000,
        maxBuffer: MAX_BUFFER
      })
  } = {}
) => {
  if (!actor) return
  let first = true

  pi.on('session_start', () => {
    first = true
  })

  pi.on('before_agent_start', () => {
    if (!first) return
    first = false
    const note = start_note(state)
    if (!note) return
    return {
      message: { customType: 'light-load', content: note, display: false }
    }
  })

  pi.registerTool({
    name: 'load',
    label: 'Load',
    description:
      'Copy a folder from storage onto this VM so search, edit, and bash can use its real files. ' +
      'Use before working in a folder that is not loaded yet.',
    promptSnippet: 'Load a folder from storage onto this VM',
    promptGuidelines: [
      'Files not listed as loaded are in storage. Call load with the folder path before searching or editing that folder.'
    ],
    parameters: {
      type: 'object',
      properties: {
        folder: {
          type: 'string',
          description: 'Folder path inside the harness, such as vault/Projects or orgs/+name/Projects.'
        }
      },
      required: ['folder']
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const asked = typeof params?.folder === 'string' ? params.folder.trim() : ''
      if (!asked) throw new Error('usage: load <folder>')
      const folder = harness_path(root, ctx?.cwd ?? root, asked)
      if (!folder) throw new Error(`${asked} is outside the harness`)
      const { stdout } = await load_folder(folder)
      return {
        content: [{ type: 'text', text: stdout.trim() || `loaded ${folder}` }],
        details: { folder }
      }
    }
  })
}

export default light_load
