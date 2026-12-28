/**
 * d2: app chat's instructions are named sections. Only a section whose text
 * changed is written to the transcript again, so the prompt cache stays warm.
 * The skill map is built from the harness at build time
 * (scripts/lib/explorer-brief.js), so chat opens without waking the VM.
 */
import brief from 'virtual:explorer-brief'
import { EXPLORER_ROOM } from './explorer-room.js'
import { person_text } from './explorer-person.js'
import { EXPLORER_RULES } from './explorer-rules.js'

export const EXPLORER_ROLE =
  "You are Explorer. Work in this tab first: the page tool answers at once. It reaches the person's Realness items, on the open page or off it: list their thoughts, query the page with a CSS selector, read one item by itemid, remove one of their statements by itemid, or save a poster by itemid into their vault. bash, read, write, and edit run on an actor, a computer that can take a minute to start; use them only for files and commands the tab cannot reach. Hand long or branching plan work to that plan's own actor with the actor tool, often as a skill call like /projects <plan>."

const SKILLS_HEADING =
  'Commands and skills. A message that starts with /<name> asks for that command or skill; the rest of the line is its input. Read its file with the read tool and follow it. For a command, its input fills $ARGUMENTS. When a task matches a skill, read that SKILL.md too.'

/** Every harness skill, as the chat box offers them after a slash. */
export const skills = brief.skills.map(({ name, description }) => ({
  name,
  description
}))

/** A description's first sentence: enough to pick the skill; its SKILL.md holds the rest. */
const LINE = 120

const first_sentence = text => {
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text
  return sentence.length > LINE
    ? `${sentence.slice(0, LINE - 1).trimEnd()}…`
    : sentence
}

/** Everything the chat box offers after a slash: pi's prompts, then its skills. */
export const commands = [
  ...brief.prompts.map(({ name, description }) => ({ name, description })),
  ...skills
]

const TOOLS_HEADING =
  'More tools. Load one with tool_search before you call it; its description and parameters come with it.'

const CODEMODE_LINE =
  'codemode: one script calls many tools, `await tools.<name>(args)`, and only what it prints comes back.'

/** The folder every path in the list shares, so it is printed once. */
const shared_folder = paths => {
  const parts = paths.map(path => `/realness/${path}`.split('/'))
  const first = parts[0] ?? []
  const shared = first
    .slice(0, -1)
    .filter((part, at) => parts.every(other => other[at] === part))
  return shared.length ? `${shared.join('/')}/` : '/realness/'
}

/** One line per command and skill: its name, its path only when it sits elsewhere, its first sentence. */
const listed = (items, slash, folder, home) =>
  items
    .map(item => {
      const rest = `/realness/${item.path}`.slice(folder.length)
      const where = rest === home(item.name) ? '' : ` (${rest})`
      return `- ${slash}${item.name}${where}: ${first_sentence(item.description)}`
    })
    .join('\n')

const skill_map = () => {
  const every = [...brief.prompts, ...brief.skills]
  const folder = shared_folder(every.map(item => item.path))
  return `# ${TOOLS_HEADING}\n\n${brief.tools.map(tool => tool.name).join(', ')}\n\n${CODEMODE_LINE}\n\n# ${SKILLS_HEADING}\n\nRead one with the read tool under ${folder}: a skill at skills/<name>/SKILL.md, a command at prompts/<name>.md. A path shown beside a name replaces that.\n\n${listed(brief.prompts, '/', folder, name => `prompts/${name}.md`)}\n${listed(brief.skills, '', folder, name => `skills/${name}/SKILL.md`)}`
}

/** Chat's own self, in the order it reads: who it is, where it is, what it can do. */
export const explorer_sections = () => [
  { key: 'role', text: `${EXPLORER_ROLE}\n\n${EXPLORER_RULES}` },
  { key: 'person', text: person_text },
  { key: 'room', text: EXPLORER_ROOM },
  { key: 'map', text: skill_map() }
]
