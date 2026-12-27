import { load_request } from '../prewalk/index.js'

const mentions = /\bplans?\b|^\s*\/projects\b/i
const skill_path = /(^|\/)skills\/projects\/SKILL\.md$/
const skill_text = /skills\/projects\/SKILL\.md|<skill name="projects"|^\s*\/skill:projects\b/
const plan_path = /(^|\/)(vault|orgs\/\+[^/]+)\/Projects\/.+\.md$/

export const REASON =
  'Blocked by plan guard: load a plan through the projects skill. Read .pi/skills/projects/SKILL.md first, then the plan.'

export const NUDGE =
  'Scott named a plan. Load it through the projects skill: read .pi/skills/projects/SKILL.md, then the plan, then answer again.'

/** True when a person's message names a plan. @param {string} text */
export const names_plan = text => !/^\s*<skill /.test(text) && mentions.test(text)

/** True when a tool call reads the projects skill. @param {string} tool @param {any} input */
export const reads_skill = (tool, input) =>
  (tool === 'read' && skill_path.test(input?.path ?? '')) || (tool === 'bash' && skill_text.test(input?.command ?? ''))

/** True when a tool call reads or changes a plan file. @param {string} tool @param {any} input */
export const touches_plan = (tool, input) =>
  ['read', 'edit', 'write'].includes(tool) && plan_path.test(input?.path ?? '')

/** @param {{ on: (event: string, handler: (event: any) => any) => void }} pi */
export default function (pi) {
  let loaded = false
  let named = false
  let nudged = false
  pi.on('input', event => {
    if (event.source === 'extension') return
    const text = event.text ?? ''
    if (skill_text.test(text) || load_request(text)) loaded = true
    named = names_plan(text)
    nudged = false
  })
  pi.on('tool_call', event => {
    if (reads_skill(event.toolName, event.input)) loaded = true
    else if (!loaded && touches_plan(event.toolName, event.input)) return { block: true, reason: REASON }
    return undefined
  })
  pi.on('agent_before_settle', event => {
    if (loaded || !named || nudged || event.outcome !== 'completed') return undefined
    nudged = true
    return {
      entries: [...event.entries, { type: 'custom_message', customType: 'plan-guard', content: NUDGE, display: false }],
      continue: true
    }
  })
}
