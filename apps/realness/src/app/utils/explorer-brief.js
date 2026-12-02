/**
 * p1: app chat starts with the harness's rules, the skills that shape plans,
 * and a list of every skill. They are the harness's own files, built into the
 * app (scripts/lib/explorer-brief.js), so chat opens without waking the VM.
 */
import brief from 'virtual:explorer-brief'

export const EXPLORER_ROLE =
  "You are Explorer. Use bash for shell requests and read, write, and edit for files. Commands and files are on the person's VM; this browser keeps the conversation. To reach a poster, thought, or statement on the open page, call the page tool with its itemid from page context; save copies it into the person's vault. Hand long or branching plan work to that plan's own actor with the actor tool, often as a skill call like /planning <plan>."

const SKILLS_HEADING =
  'Skills. When a task matches a description, read that SKILL.md with the read tool and follow it. A message that starts with /<name> asks for that skill; the rest of the line is its input.'

/** Every harness skill, as the chat box offers them after a slash. */
export const skills = brief.skills.map(({ name, description }) => ({
  name,
  description
}))

/** The instructions chat starts with: its role, each harness file, then the skill list. */
export const explorer_instructions = () =>
  [
    EXPLORER_ROLE,
    ...brief.files.map(
      ([heading, path, text]) =>
        `# ${heading} (/realness/${path})\n\n${text.trim()}`
    ),
    `# ${SKILLS_HEADING}\n\n${brief.skills
      .map(
        skill =>
          `- ${skill.name} (/realness/${skill.path}): ${skill.description}`
      )
      .join('\n')}`
  ].join('\n\n')
