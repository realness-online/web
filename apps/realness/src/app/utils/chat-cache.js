/**
 * d8: chat's cache lives in the provider, and it lapses. After a long gap the
 * next request would carry the whole history at full price, so chat starts a
 * new context with a handoff of the last turns and caches a small prompt again.
 */

import { read_contextual_message } from './chat-context.js'

/** The provider's short cache window; a longer gap means the prefix is gone. */
const MS_PER_SECOND = 1000
const MS_PER_MINUTE = 60 * MS_PER_SECOND
export const CACHE_WINDOW_MS = 5 * MS_PER_MINUTE

/** How much of the last turns the handoff carries. */
const HANDOFF = 1_200
const KEPT_TURNS = 2

/**
 * @param {number | undefined} last when the last turn was sent
 * @param {number} now
 */
export const lapsed = (last, now) =>
  last !== undefined && now - last >= CACHE_WINDOW_MS

/**
 * A message's words: its content as text, or the text parts of a list, which
 * is how a model's answer arrives beside its tool calls.
 * @param {unknown} content
 */
const words_of = (content, role) =>
  words_of_text(
    role === 'user' && typeof content === 'string'
      ? read_contextual_message(content).text
      : content
  )

const words_of_text = content =>
  (Array.isArray(content)
    ? content
        .filter(part => part?.type === 'text')
        .map(part => part.text)
        .join(' ')
    : String(content ?? '')
  )
    .replace(/\s+/g, ' ')
    .trim()

/** The last turns as one short note, or undefined to start from nothing. */
export const handoff_of = messages => {
  const turns = messages
    .filter(message => message.role === 'user' || message.role === 'assistant')
    .map(message => ({
      role: message.role,
      text: words_of(message.content, message.role)
    }))
    .filter(turn => turn.text)
  if (!turns.length) return undefined
  const kept = turns
    .slice(-KEPT_TURNS * 2)
    .map(
      ({ role, text }) =>
        `${role === 'user' ? 'They asked' : 'You answered'}: ${text}`
    )
  const note = `Earlier in this chat. ${kept.join(' ')}`
  return note.length > HANDOFF ? `${note.slice(0, HANDOFF - 1)}…` : note
}
