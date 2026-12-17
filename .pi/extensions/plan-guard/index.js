const mentions = /\bplans?\b|^\s*\/planning\b/i
const skill_path = /(^|\/)skills\/planning\/SKILL\.md$/
const skill_text = /skills\/planning\/SKILL\.md|<skill name="planning"/
const plan_path = /(^|\/)(vault|orgs\/\+[^/]+)\/Projects\/.+\.md$/

export const REASON =
  'Blocked by plan guard: load a plan through the planning skill. Read .pi/skills/planning/SKILL.md first, then the plan.'

export const NUDGE =
  'Scott named a plan. Load it through the planning skill: read .pi/skills/planning/SKILL.md, then the plan, then answer again.'

/** True when a person's message names a plan. @param {string} text */
export const names_plan = text => !/^\s*<skill /.test(text) && mentions.test(text)

/** True when a tool call reads the planning skill. @param {string} tool @param {any} input */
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
    if (skill_text.test(text)) loaded = true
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
