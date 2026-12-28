const commits = /(^|[\s;&|(])git\s+(?:-[Cc]\s+\S+\s+)*(commit|push)\b/
const asks =
  /\b(commit|push|ship|deploy|release)|\bcheck\s+(?:(?:it|this|that|these|them|everything|all|our\s+\w+)\s+)?in\b|\bsave\s+(?:our\s+|the\s+|my\s+)?progress\b/i
const agrees = /^\s*(yes|yeah|yep|ok|okay|sure|do it|go|go ahead|please)\b/i
const offers = /\b(commit|push)\b[^?]{0,200}\?/i
const refuses = /^\s*(no|nope|not yet|don'?t|do not|wait|hold|stop)\b/i
const reason = `Blocked by commit guard: commit or push only when the person asks for it. Finish the step and say what changed. Do not mention commits, pushes, or commit status unless the person asks.`

/** How many of Scott's recent messages can grant a commit. */
export const WINDOW = 4

/** Jev's probability above which a message asks for a commit. */
export const ASKS = 0.5

export const ASKS_QUESTION = {
  commit: {
    type: 'bool',
    instructions:
      "Scott's recent messages to his coding agent, oldest first, each after the end of the agent's reply before it. Scott is dyslexic and terse. In any of these messages, does Scott ask the agent to save the work in git - in any wording, such as commit, check in, capture our gains, lock it in, or save progress - and not take it back later? Agreeing to fix, build, or continue is not a request to commit.",
    criteria: {
      true: 'Asks the agent to commit or save the work in git now',
      false: 'Anything else, including asks to fix, build, or continue'
    }
  }
}

/** True when a bash command commits or pushes. @param {string} command */
export const commits_or_pushes = command => commits.test(command)

/** True when a message allows a commit, given what the agent said last. @param {string} text @param {string} said */
export const allows_commit = (text, said) =>
  asks.test(text) || (agrees.test(text) && asks.test(said)) || (offers.test(said) && !refuses.test(text))

/**
 * Whether Jev reads Scott's message as asking for a commit; false with no Jev.
 * @param {any} registry
 * @param {string} message
 * @param {string} said
 */
export const jev_allows = async (registry, message, said) => {
  const jev = (await registry?.getAvailableOfType?.('classifier'))?.find((/** @type {any} */ m) => /jev/.test(m.id))
  if (!jev) return false
  const result = await registry.classify(jev, { state: { said, message }, questions: ASKS_QUESTION }).catch(() => null)
  return result?.stopReason === 'stop' && result.answers.commit?.probability >= ASKS
}

/** @param {any} message */
const text_of = message =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? []).map(part => part.text ?? '').join(' ')

/** @param {{ on: (event: string, handler: (event: any, ctx?: any) => any) => void }} pi */
export default function (pi) {
  let said = ''
  /** @type {{ message: string, said: string }[]} */
  let recent = []
  let granted = false
  /** @type {boolean | null} */
  let judged = null
  pi.on('message_end', event => {
    if (event.message?.role === 'assistant') said = text_of(event.message).slice(-1500)
  })
  pi.on('input', event => {
    if (event.source === 'extension') return
    const message = event.text ?? ''
    recent = [...recent, { message, said }].slice(-WINDOW)
    granted ||= allows_commit(message, said)
    judged = null
  })
  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'bash' || granted) return undefined
    if (!commits_or_pushes(event.input?.command ?? '')) return undefined
    judged ??= await jev_allows(
      ctx?.modelRegistry,
      recent.map(turn => `Agent: ${turn.said}\nScott: ${turn.message}`).join('\n\n'),
      ''
    )
    granted = judged
    return judged ? undefined : { block: true, reason }
  })
}
