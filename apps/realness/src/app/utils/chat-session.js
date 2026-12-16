/**
 * d9: a GUI chat, written to the person's vault as one session page, in pi's
 * HTML session name. The browser is the pen; sync puts the file where the
 * vault lives, on a Mac or in the cloud.
 */
import { synced } from '@/utils/storage-mode'

const SITE = 'https://realness.online'
const STYLE = `<link rel="stylesheet" href="${SITE}/style.css">`

/** One file per chat: the id names it, so every browser rewrites the same file. */
export const session_name = ({ id }) => `${id}.html`

/** Where the session sits in one person's vault. */
export const session_path = ({ id, owner }) =>
  `people/${owner}/vault/Sessions/${session_name({ id })}`

/**
 * The time this chat's header shows: fixed at its first save.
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

const identity_key = database => `realness.explorer.session.${database}`

/**
 * The active chat's id and start time. A chat without a record started with
 * its first message, so a legacy account id no longer carries an old date.
 * @param {string} database
 * @param {Array<{ timestamp?: number | string }>} messages
 * @param {string} now
 */
const chat_identity = (database, messages, now) => {
  const key = identity_key(database)
  const kept = localStorage.getItem(key)
  if (kept) return JSON.parse(kept)
  const id = database.replace(/^realness-explorer-/, '')
  const first = messages.find(message => typeof message.timestamp === 'number')
  const at =
    typeof first?.timestamp === 'number'
      ? new Date(first.timestamp).toISOString()
      : session_start(id, now)
  const identity = { id, at }
  localStorage.setItem(key, JSON.stringify(identity))
  return identity
}

/**
 * Start a new chat after /new: a new id names its file and its start is now.
 * The old chat keeps its own file.
 * @param {string} database
 * @param {string} [now]
 */
export const new_chat_session = (database, now = new Date().toISOString()) => {
  const identity = {
    id: globalThis.crypto?.randomUUID?.() ?? `chat-${Date.now()}`,
    at: now
  }
  localStorage.setItem(identity_key(database), JSON.stringify(identity))
  return identity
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

/** The time one message was said: its own when it has one, else the session's start. */
const time_of = (message, at) =>
  typeof message.timestamp === 'number'
    ? new Date(message.timestamp).toISOString()
    : (message.timestamp ?? at)

/**
 * One member's rows: each user and assistant message, and none of the tool calls.
 * @param {Array<{ role: string, content: unknown, timestamp?: number | string }>} messages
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
          timestamp: time_of(message, at),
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
  const messages = await session.pi.readTranscript(
    session.storage,
    session.pi.BACKGROUND_CONTEXT
  )
  if (!messages.length) return null
  const { id, at: start } = chat_identity(session.database, messages, at)
  const details = { id, at: start, owner }
  const text = chat_session_text(messages, details, session.pi.entryToHtmlLine)
  const path = session_path(details)
  await store.upload(path, text, { contentType: 'text/html' })
  const bytes = new TextEncoder().encode(text).length
  localStorage.setItem(`realness.explorer.session-bytes.${id}`, String(bytes))
  return { path, bytes, turns: messages.length }
}
