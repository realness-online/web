const skips = /--no-verify\b|(^|[\s;&|(])git\s+(-\S+\s+)*commit\s+(-\S*\s+)*-\w*n\b|HUSKY=0|core\.hooksPath=\/dev\/null/
const asked = /no-?verify|skip (the )?(hooks?|checks)/i
const reason = `Blocked by hook guard: the commit and push hooks are on-purpose checks. Run them, read what fails, and fix it. Skip them only when the person asks for it in this message.`

const heredoc = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g

/** True when a bash command skips the git hooks; heredoc text is data. @param {string} command */
export const skips_hooks = command => skips.test(command.replace(heredoc, ''))

/** @param {{ on: (event: string, handler: (event: any) => any) => void }} pi */
export default function (pi) {
  let allowed = false
  pi.on('input', event => {
    if (event.source !== 'extension') allowed = asked.test(event.text ?? '')
  })
  pi.on('tool_call', event => {
    if (event.toolName !== 'bash' || allowed) return undefined
    return skips_hooks(event.input?.command ?? '') ? { block: true, reason } : undefined
  })
}
