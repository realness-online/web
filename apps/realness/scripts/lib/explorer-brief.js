/**
 * p1: `virtual:explorer-brief` holds the harness files app chat starts with,
 * and every skill's name and description, read from the harness at build
 * time. Only their text reaches the app; the dev server never opens the
 * harness folder to the network.
 */
import {
  readFileSync as read_file_sync,
  readdirSync as read_dir_sync,
  existsSync as exists_sync
} from 'node:fs'
import { join } from 'node:path'

const ID = 'virtual:explorer-brief'
const RESOLVED = `\0${ID}`
const HARNESS = new URL('../../../../', import.meta.url).pathname
const SKILLS = '.pi/skills'

/** Each file chat starts with: its heading and its place in the harness. */
const BRIEF_FILES = [
  ['Harness rules', '.pi/agent/APPEND_SYSTEM.md'],
  ['Skill: planning', '.pi/skills/planning/SKILL.md'],
  ['Skill: vault', '.pi/skills/vault/SKILL.md']
]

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

/**
 * Every skill in the harness: name, description, and SKILL.md path.
 * @param {string} [root]
 * @returns {Array<{ name: string, description: string, path: string }>}
 */
export const read_skills = (root = HARNESS) =>
  read_dir_sync(join(root, SKILLS))
    .map(folder => `${SKILLS}/${folder}/SKILL.md`)
    .filter(path => exists_sync(join(root, path)))
    .map(path => {
      const text = read_file_sync(join(root, path), 'utf8')
      const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
      return {
        name: field(front, 'name'),
        description: field(front, 'description'),
        path
      }
    })
    .filter(skill => skill.name)

export const explorer_brief = () => ({
  name: 'explorer-brief',
  resolveId: source => (source === ID ? RESOLVED : null),
  load(id) {
    if (id !== RESOLVED) return null
    const files = BRIEF_FILES.map(([heading, path]) => {
      const file = join(HARNESS, path)
      this.addWatchFile(file)
      return [heading, path, read_file_sync(file, 'utf8')]
    })
    const skills = read_skills()
    for (const skill of skills) this.addWatchFile(join(HARNESS, skill.path))
    return `export default ${JSON.stringify({ files, skills })}`
  }
})
