const commits = /(^|[\s;&|(])git\s+(?:-[Cc]\s+\S+\s+)*(commit|push)\b/
const asks = /\b(commit|push|ship|deploy|release)/i
const agrees = /^\s*(yes|yeah|yep|ok|okay|sure|do it|go|go ahead|please)\b/i
const reason = `Blocked by commit guard: commit or push only when the person asks for it. Finish the step and say what changed. Do not mention commits, pushes, or commit status unless the person asks.`

/** True when a bash command commits or pushes. @param {string} command */
export const commits_or_pushes = command => commits.test(command)

/** True when a message allows a commit, given what the agent said last. @param {string} text @param {string} said */
export const allows_commit = (text, said) => asks.test(text) || (agrees.test(text) && asks.test(said))

/** @param {any} message */
const text_of = message =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? []).map(part => part.text ?? '').join(' ')

/** @param {{ on: (event: string, handler: (event: any) => any) => void }} pi */
export default function (pi) {
  let said = ''
  let allowed = false
  pi.on('message_end', event => {
    if (event.message?.role === 'assistant') said = text_of(event.message).slice(-600)
  })
  pi.on('input', event => {
    if (event.source !== 'extension') allowed = allows_commit(event.text ?? '', said)
  })
  pi.on('tool_call', event => {
    if (event.toolName !== 'bash' || allowed) return undefined
    return commits_or_pushes(event.input?.command ?? '') ? { block: true, reason } : undefined
  })
}
