/**
 * Run guard: Scott runs npm run local. A bash call that would
 * start it is blocked, with a reason to ask him instead.
 */

/** @type {{ name: string, pattern: RegExp }[]} */
export const RULES = [{ name: 'the local stack', pattern: /\bnpm\s+(run\s+)?local\b/ }]

/** The rule a command breaks, or null. */
export const blocked_by = command => {
  if (typeof command !== 'string') return null
  return RULES.find(rule => rule.pattern.test(command))?.name ?? null
}

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
const run_guard = pi => {
  pi.on('tool_call', event => {
    if (event.toolName !== 'bash') return
    const input = /** @type {Record<string, unknown>} */ (event.input ?? {})
    const name = blocked_by(input.command)
    if (!name) return
    return {
      block: true,
      reason: `Blocked: Scott runs ${name}, not the agent. Why: agent-started servers took his ports, ran without his secrets, and killed his running stack. Ask him to run it; give him the exact command.`
    }
  })
}

export default run_guard
