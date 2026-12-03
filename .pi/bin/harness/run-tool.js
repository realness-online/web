#!/usr/bin/env node
/**
 * Runs one tool from a pi extension through pi's own extension loader: GUI
 * chat calls this on the person's VM, so its tools are pi's own.
 *
 *   node .pi/bin/harness/run-tool.js <extension> <tool> '<json params>'
 *   node .pi/bin/harness/run-tool.js <extension> --list
 *   node .pi/bin/harness/run-tool.js --all
 *
 * `<extension>` is an extension's entry file or folder, as pi takes it.
 */
import {
  existsSync as exists_sync,
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  readdirSync as read_dir_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync,
  statSync as stat_sync
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL as path_to_file_url } from 'node:url'

const root = resolve(import.meta.dirname, '../../..')
const LOADER = join(root, '.pi/runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js')

/**
 * Loads one extension in a scratch agent folder and gives its registered tools.
 * @template T
 * @param {string} extension
 * @param {(tools: Array<any>, cwd: string) => Promise<T>} use
 * @returns {Promise<T>}
 */
const with_tools = async (extension, use) => {
  const parent = join(root, 'artifacts/tmp')
  mkdir_sync(parent, { recursive: true })
  const scratch = mkdtemp_sync(join(parent, 'run-tool-'))
  const keys = ['PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR']
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  process.env.PI_CODING_AGENT_DIR ??= join(scratch, '.pi/agent')
  process.env.PI_CODING_AGENT_SESSION_DIR ??= join(scratch, 'sessions')
  try {
    const { loadExtensions: load_extensions } = await import(path_to_file_url(LOADER).href)
    const loaded = await load_extensions([resolve(extension)], root)
    if (loaded.errors.length) throw new Error(loaded.errors.map(error => error.error).join('\n'))
    const tools = loaded.extensions.flatMap(found => [...found.tools.values()].map(tool => tool.definition))
    return await use(tools, root)
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    rm_sync(scratch, { recursive: true, force: true })
  }
}

const AGENT = join(root, '.pi/agent')
const NPM = 'npm:'
const is_entry = name => name.endsWith('.ts') || name.endsWith('.js')
const manifest = folder => {
  const file = join(folder, 'package.json')
  return exists_sync(file) ? (JSON.parse(read_file_sync(file, 'utf8')).pi ?? {}) : {}
}

/** A folder's entries, as pi resolves them: its package's `pi.extensions`, else its index. */
const folder_entries = folder => {
  const declared = (manifest(folder).extensions ?? []).map(path => resolve(folder, path)).filter(exists_sync)
  if (declared.length) return declared
  return ['index.ts', 'index.js']
    .map(name => join(folder, name))
    .filter(exists_sync)
    .slice(0, 1)
}

/** One level of a folder, as pi discovers extensions in it. */
const discover = folder =>
  exists_sync(folder)
    ? read_dir_sync(folder, { withFileTypes: true }).flatMap(entry => {
        const path = join(folder, entry.name)
        if (entry.isFile() && is_entry(entry.name)) return [path]
        return entry.isDirectory() ? folder_entries(path) : []
      })
    : []

/** A configured path: a folder pi discovers in, or one entry file. */
const configured = path => (stat_sync(path).isDirectory() ? discover(path) : [path])

/** Every extension entry pi loads from settings: its own folders, then each npm package. */
export const pi_extensions = () => {
  const settings = JSON.parse(read_file_sync(join(AGENT, 'settings.json'), 'utf8'))
  const own = (settings.extensions ?? [])
    .filter(path => !path.startsWith('-') && !path.includes(':'))
    .map(path => resolve(AGENT, path))
    .filter(exists_sync)
    .flatMap(configured)
  const packages = (settings.packages ?? [])
    .filter(source => source.startsWith(NPM))
    .map(source => join(AGENT, 'npm/node_modules', source.slice(NPM.length)))
    .flatMap(folder =>
      (manifest(folder).extensions ?? [])
        .map(path => resolve(folder, path))
        .filter(exists_sync)
        .flatMap(configured)
    )
  return [...own, ...packages]
}

/**
 * Each tool's name, description, and parameter schema.
 * @param {string} extension
 */
export const extension_tools = extension =>
  with_tools(extension, async tools =>
    tools.map(({ name, description, parameters }) => ({
      name,
      description,
      parameters: JSON.parse(JSON.stringify(parameters))
    }))
  )

/**
 * Calls one tool and returns its text output.
 * @param {string} extension
 * @param {string} name
 * @param {object} params
 */
export const run_tool = (extension, name, params) =>
  with_tools(extension, async (tools, cwd) => {
    const tool = tools.find(candidate => candidate.name === name)
    if (!tool) throw new Error(`${extension} has no tool ${name}`)
    const result = await tool.execute('chat', params, undefined, undefined, { cwd })
    return result.content
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('\n')
  })

if (import.meta.url === path_to_file_url(process.argv[1] ?? '').href) {
  const [extension, name, params = '{}'] = process.argv.slice(2)
  const all = async () => {
    const found = []
    for (const entry of pi_extensions())
      for (const tool of await extension_tools(entry)) found.push({ extension: relative(root, entry), ...tool })
    return found
  }
  const output =
    extension === '--all'
      ? JSON.stringify(await all())
      : name === '--list'
        ? JSON.stringify(await extension_tools(extension))
        : await run_tool(extension, name, JSON.parse(params))
  process.stdout.write(`${output}\n`)
}
