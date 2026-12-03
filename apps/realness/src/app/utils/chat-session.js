/**
 * d9: a GUI chat, written to the person's vault as one session page, in pi's
 * HTML session name. The browser is the pen; sync puts the file where the
 * vault lives, on a Mac or in the cloud.
 */
import { synced } from '@/utils/storage-mode'

const SITE = 'https://realness.online'
const STYLE = `<link rel="stylesheet" href="${SITE}/style.css">`

/** A stamp as pi writes it in a session file name. */
const stamp = at => at.replace(/[:.]/g, '-')

/** The file name pi gives a session: its time, then its id. */
export const session_name = ({ id, at }) => `${stamp(at)}_${id}.html.gz`

/** Where the session sits in one person's vault. */
export const session_path = ({ id, at, owner }) =>
  `people/${owner}/vault/Sessions/${session_name({ id, at })}`

/**
 * The time this chat's file is named by: fixed at its first save, so every
 * later save rewrites one file.
 * @param {string} id
 * @param {string} now
 */
export const session_start = (id, now) => {
  const key = `realness.explorer.session-start.${id}`
  const kept = localStorage.getItem(key)
  if (kept) return kept
  localStorage.setItem(key, now)
  return now
}

/**
 * The first member: the style link and the session row.
 * @param {{ id: string, at: string, owner?: string }} details
 * @param {Function} to_line pi's `entryToHtmlLine`
 */
export const chat_session_header = ({ id, at, owner }, to_line) =>
  [
    STYLE,
    to_line({ type: 'session', id, timestamp: at, cwd: '/realness' }, id, owner)
  ].join('\n')

/**
 * One member's rows: each user and assistant message, and none of the tool calls.
 * @param {Array<{ role: string, content: unknown }>} messages
 * @param {{ id: string, at: string, owner?: string }} details
 * @param {Function} to_line pi's `entryToHtmlLine`
 */
export const chat_session_rows = (messages, { id, at, owner }, to_line) =>
  messages
    .map((message, index) => ({ message, index }))
    .filter(
      ({ message }) => message.role === 'user' || message.role === 'assistant'
    )
    .map(({ message, index }) =>
      to_line(
        {
          type: 'message',
          id: `${id}-${index}`,
          timestamp: at,
          message: { role: message.role, content: text_of(message.content) }
        },
        id,
        owner
      )
    )
    .join('\n')

/** The part of a message a session keeps: its text. */
const text_of = content =>
  typeof content === 'string'
    ? content
    : (content ?? [])
        .filter(part => part.type === 'text')
        .map(part => part.text)
        .join('\n')

/** The whole session page: its header, then every turn so far, ending in a newline. */
export const chat_session_text = (messages, details, to_line) =>
  `${[
    chat_session_header(details, to_line),
    chat_session_rows(messages, details, to_line)
  ].join('\n')}\n`

/**
 * Writes this chat's session to the person's vault. Sync places it on the
 * Mac or in the cloud. Best effort: a failed write drops the chat's own
 * log, never its turn.
 * @param {{ pi: { readTranscript: Function, entryToHtmlLine: Function, BACKGROUND_CONTEXT: any }, storage: any, database: string }} session
 * @param {{ owner?: string, at?: string, store?: { upload: Function } | null }} [details]
 * @returns {Promise<{ path: string, bytes: number, turns: number } | null>} what was sent
 */
export const save_chat_session = async (
  session,
  { owner, at = new Date().toISOString(), store = synced } = {}
) => {
  if (!owner || !store) return null
  const id = session.database.replace(/^realness-explorer-/, '')
  const messages = await session.pi.readTranscript(
    session.storage,
    session.pi.BACKGROUND_CONTEXT
  )
  if (!messages.length) return null
  const details = { id, at: session_start(id, at), owner }
  const text = chat_session_text(messages, details, session.pi.entryToHtmlLine)
  const path = session_path(details)
  await store.upload(path, text, { contentType: 'text/html' })
  const bytes = new TextEncoder().encode(text).length
  localStorage.setItem(`realness.explorer.session-bytes.${id}`, String(bytes))
  return { path, bytes, turns: messages.length }
}
