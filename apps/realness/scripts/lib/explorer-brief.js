/**
 * p1: `virtual:explorer-brief` holds every skill's name, description, and place
 * in the harness, read at build time. Only their text reaches the app; the dev
 * server never opens the harness folder to the network. o5:
 * `virtual:explorer-texts` holds each one's text for chat, its `rooms: mac`
 * parts cut, so chat reads a skill in the tab.
 */
import { execFileSync as exec_file_sync } from 'node:child_process'
import {
  readFileSync as read_file_sync,
  readdirSync as read_dir_sync,
  existsSync as exists_sync
} from 'node:fs'
import { basename, join } from 'node:path'

const ID = 'virtual:explorer-brief'
const RESOLVED = `\0${ID}`
const TEXTS = 'virtual:explorer-texts'
const TEXTS_RESOLVED = `\0${TEXTS}`
const HARNESS = new URL('../../../../', import.meta.url).pathname
const SKILLS = '.pi/skills'

/**
 * One front matter field, folded or on one line.
 * @param {string} front
 * @param {string} key
 */
const field = (front, key) => {
  const lines = front.split('\n')
  const at = lines.findIndex(line => line.startsWith(`${key}:`))
  if (at < 0) return ''
  const first = lines[at].slice(key.length + 1).trim()
  if (first && !/^[>|]-?$/.test(first))
    return first.replace(/^(['"])(.*)\1$/, '$2')
  const rest = []
  for (const line of lines.slice(at + 1)) {
    if (!/^\s/.test(line)) break
    rest.push(line.trim())
  }
  return rest.join(' ')
}

/** One indented field of `metadata:`, such as `rooms`. */
const metadata_field = (front, key) => {
  const lines = front.split('\n')
  const at = lines.findIndex(line => line === 'metadata:')
  if (at < 0) return ''
  const line = lines
    .slice(at + 1)
    .find(inner => inner.trim().startsWith(`${key}:`))
  return line ? field(line.trim(), key) : ''
}

/**
 * Every skill in the harness: name, description, its rooms, and SKILL.md path.
 * A skill marked `rooms: mac` reads the Mac's own files, which chat cannot.
 * @param {string} [root]
 * @returns {Array<{ name: string, description: string, rooms: string[], path: string }>}
 */
const PACKAGES = '.pi/agent/npm/node_modules'
const NPM = 'npm:'

/** Each skill folder pi reads: `.pi/skills`, then each npm package's `pi.skills` in settings. */
const skill_folders = root => {
  const settings = join(root, '.pi/agent/settings.json')
  const packages = exists_sync(settings)
    ? (JSON.parse(read_file_sync(settings, 'utf8')).packages ?? [])
    : []
  return [
    SKILLS,
    ...packages
      .filter(source => source.startsWith(NPM))
      .map(source => `${PACKAGES}/${source.slice(NPM.length)}`)
      .filter(folder => exists_sync(join(root, folder, 'package.json')))
      .flatMap(folder =>
        (
          JSON.parse(read_file_sync(join(root, folder, 'package.json'), 'utf8'))
            .pi?.skills ?? []
        ).map(skills => join(folder, skills))
      )
  ]
}

/**
 * The part of a markdown file one room reads. A `<!-- rooms: mac -->` line
 * keeps what follows for the rooms it names, until the next heading or
 * marker. No marker means every room, and a heading left with no body goes.
 * @param {string} text
 * @param {string} room
 */
export const for_room = (text, room) => {
  /** @type {Array<{ heading: string | null, lines: string[] }>} */
  const blocks = [{ heading: null, lines: [] }]
  let rooms = null
  for (const line of text.split('\n')) {
    const marker = /^<!--\s*rooms:\s*(.+?)\s*-->$/.exec(line.trim())
    if (marker) {
      rooms = rooms_of(marker[1])
      continue
    }
    if (/^#{1,6} /.test(line)) {
      rooms = null
      blocks.push({ heading: line, lines: [] })
      continue
    }
    if (!rooms || rooms.includes(room)) blocks.at(-1).lines.push(line)
  }
  return blocks
    .filter(block => !block.heading || block.lines.some(line => line.trim()))
    .map(block =>
      [block.heading, ...block.lines].filter(line => line !== null).join('\n')
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The rooms a line names: `rooms: mac, chat`, or every room when absent. */
export const rooms_of = line =>
  line
    ? line
        .replace(/^[[(]|[)\]]$/g, '')
        .split(',')
        .map(room => room.trim())
        .filter(Boolean)
    : ['mac', 'chat']

/** A skill chat keeps: one that names chat, or names no room. */
export const for_chat = skill => skill.rooms.includes('chat')

/**
 * The rooms a skill's folder declares, for a package whose files an install
 * rewrites. `.pi/agent/rooms.json` holds `{ "packages": { "<name>": [...] } }`.
 * @param {string} root
 * @returns {Record<string, string[]>}
 */
const package_rooms = root => {
  const file = join(root, '.pi/agent/rooms.json')
  if (!exists_sync(file)) return {}
  return JSON.parse(read_file_sync(file, 'utf8')).packages ?? {}
}

/** The rooms `.pi/agent/rooms.json` gives each of `.pi/extensions`, by folder name. */
const extension_rooms_of = root => {
  const file = join(root, '.pi/agent/rooms.json')
  if (!exists_sync(file)) return {}
  return JSON.parse(read_file_sync(file, 'utf8')).extensions ?? {}
}

/** The `.pi/extensions` folder a tool comes from, or null. */
export const extension_of = path =>
  /^\.pi\/extensions\/([^/]+)\//.exec(path)?.[1] ?? null

/** The package a skill's path lives in, or null for `.pi/skills`. */
export const package_of = path => {
  const found = new RegExp(`^${PACKAGES}/([^/]+)/`).exec(path)
  return found ? found[1] : null
}

export const read_skills = (root = HARNESS) =>
  skill_folders(root)
    .filter(folder => exists_sync(join(root, folder)))
    .flatMap(folder =>
      read_dir_sync(join(root, folder)).map(
        name => `${folder}/${name}/SKILL.md`
      )
    )
    .filter(path => exists_sync(join(root, path)))
    .map(path => {
      const text = read_file_sync(join(root, path), 'utf8')
      const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
      const declared = package_rooms(root)[package_of(path)]
      return {
        name: field(front, 'name'),
        description: field(front, 'description'),
        rooms: declared ?? rooms_of(metadata_field(front, 'rooms')),
        path
      }
    })
    .filter(skill => skill.name)

/** Each prompt folder pi reads: settings `prompts` (relative to `.pi/agent`), then each package's `pi.prompts`. */
const prompt_folders = root => {
  const settings_file = join(root, '.pi/agent/settings.json')
  const settings = exists_sync(settings_file)
    ? JSON.parse(read_file_sync(settings_file, 'utf8'))
    : {}
  return [
    ...(settings.prompts ?? []).map(folder => join('.pi/agent', folder)),
    ...(settings.packages ?? [])
      .filter(source => source.startsWith(NPM))
      .map(source => `${PACKAGES}/${source.slice(NPM.length)}`)
      .filter(folder => exists_sync(join(root, folder, 'package.json')))
      .flatMap(folder =>
        (
          JSON.parse(read_file_sync(join(root, folder, 'package.json'), 'utf8'))
            .pi?.prompts ?? []
        ).map(prompts => join(folder, prompts))
      )
  ]
}

/**
 * Every prompt pi offers as a slash command: name, description, and the text it expands to.
 * @param {string} [root]
 * @returns {Array<{ name: string, description: string, content: string }>}
 */
export const read_prompts = (root = HARNESS) =>
  prompt_folders(root)
    .filter(folder => exists_sync(join(root, folder)))
    .flatMap(folder =>
      read_dir_sync(join(root, folder))
        .filter(name => name.endsWith('.md'))
        .map(name => {
          const text = read_file_sync(join(root, folder, name), 'utf8')
          const front = /^---\n([\s\S]*?)\n---\n?/.exec(text)
          return {
            name: basename(name, '.md'),
            description: field(front?.[1] ?? '', 'description'),
            rooms: rooms_of(metadata_field(front?.[1] ?? '', 'rooms')),
            path: join(folder, name)
          }
        })
    )

const RUN_TOOL = '.pi/bin/harness/run-tool.js'

/**
 * Every tool pi's extensions register, listed by pi's own loader; chat runs each on the VM.
 * @param {string} [root]
 * @returns {Array<{ extension: string, name: string, description: string, parameters: object }>}
 */
export const read_tools = (root = HARNESS) =>
  exists_sync(join(root, RUN_TOOL))
    ? JSON.parse(
        exec_file_sync('node', [join(root, RUN_TOOL), '--all'], {
          cwd: root,
          encoding: 'utf8'
        })
      )
    : []

export const explorer_brief = ({ root = HARNESS } = {}) => ({
  name: 'explorer-brief',
  resolveId: source =>
    ({ [ID]: RESOLVED, [TEXTS]: TEXTS_RESOLVED })[source] ?? null,
  load(id) {
    if (id === TEXTS_RESOLVED) {
      const files = [
        ...read_skills(root).filter(for_chat),
        ...read_prompts(root).filter(for_chat)
      ]
      const texts = Object.fromEntries(
        files.map(({ path }) => {
          this.addWatchFile(join(root, path))
          return [
            path,
            for_room(read_file_sync(join(root, path), 'utf8'), 'chat')
          ]
        })
      )
      return `export default ${JSON.stringify(texts)}`
    }
    if (id !== RESOLVED) return null
    const skills = read_skills(root).filter(for_chat)
    for (const skill of skills) this.addWatchFile(join(root, skill.path))
    const prompts = read_prompts(root).filter(for_chat)
    const rooms = package_rooms(root)
    const extension_rooms = extension_rooms_of(root)
    const tools = read_tools(root).filter(tool =>
      (
        rooms[package_of(tool.extension)] ??
        extension_rooms[extension_of(tool.extension)] ?? ['chat']
      ).includes('chat')
    )
    return `export default ${JSON.stringify({ skills, prompts, tools })}`
  }
})
