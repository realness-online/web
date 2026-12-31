import { describe, expect, it } from 'vite-plus/test'
import {
  chat_session_header,
  chat_session_rows,
  chat_session_text,
  new_chat_session,
  save_chat_session,
  session_name,
  session_path,
  session_start
} from '@/utils/chat-session'

/** pi's writer, as the browser imports it (scripts/lib/durable-entry.js). */
const to_line = (entry, id, owner) => {
  const base = `${owner ? `/${owner}` : ''}/sessions/${entry.id}`
  return `<article itemscope itemtype="/sessions/${entry.type}" itemid="${base}">${Object.entries(
    entry
  )
    .filter(([key]) => key !== 'type' && key !== 'id')
    .map(
      ([key, value]) =>
        `<span itemprop="${key}">${JSON.stringify(value)}</span>`
    )
    .join('')}</article>`
}

const chat = messages => ({
  pi: {
    BACKGROUND_CONTEXT: {},
    entryToHtmlLine: to_line,
    readTranscript: async () => messages
  },
  storage: {},
  database: 'realness-explorer-abc'
})

const details = {
  id: 'abc',
  at: '2026-12-02T22:00:00.000Z',
  owner: '+16282281824'
}

describe('a GUI chat session file', () => {
  it('d9: the page opens with the style link and the session row', () => {
    const lines = chat_session_header(details, to_line).split('\n')
    expect(lines[0]).toContain('<link rel="stylesheet"')
    expect(lines[1]).toContain('itemtype="/sessions/session"')
    expect(lines[1]).toContain('itemid="/+16282281824/sessions/abc"')
    expect(lines[1]).toContain('itemprop="cwd"')
  })

  it('writes one row per user and assistant message', () => {
    const rows = chat_session_rows(
      [
        { role: 'user', content: 'make an animation' },
        { role: 'assistant', content: 'Four posters found.' }
      ],
      details,
      to_line
    )
    expect(rows.split('\n')).toHaveLength(2)
    expect(rows).toContain('make an animation')
    expect(rows).toContain('Four posters found.')
  })

  it('b7: keeps the time each message was said, not the session start', () => {
    const rows = chat_session_rows(
      [
        {
          role: 'user',
          content: 'first',
          timestamp: Date.parse('2026-12-15T22:10:00.000Z')
        },
        {
          role: 'assistant',
          content: 'second',
          timestamp: Date.parse('2026-12-15T22:11:30.000Z')
        },
        { role: 'user', content: 'old' }
      ],
      details,
      to_line
    )
    expect(rows).toContain('itemprop="timestamp">"2026-12-15T22:10:00.000Z"<')
    expect(rows).toContain('itemprop="timestamp">"2026-12-15T22:11:30.000Z"<')
    expect(rows).toContain(`itemprop="timestamp">"${details.at}"<`)
  })

  it('keeps tool calls and their results in the file', () => {
    const rows = chat_session_rows(
      [
        {
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              id: 't1',
              name: 'read',
              arguments: { path: 'a.md' }
            }
          ]
        },
        {
          role: 'toolResult',
          toolCallId: 't1',
          content: [{ type: 'text', text: 'body of a' }]
        }
      ],
      details,
      to_line
    )
    expect(rows.split('\n')).toHaveLength(2)
    expect(rows).toContain('a.md')
    expect(rows).toContain('body of a')
    expect(rows).toContain('toolResult')
  })

  it('ends the page with a newline, as pi reads a session member', () => {
    const text = chat_session_text(
      [{ role: 'user', content: 'hello' }],
      details,
      to_line
    )
    expect(text.endsWith('\n')).toBe(true)
  })

  it('keeps a message written in parts whole', () => {
    const rows = chat_session_rows(
      [
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'hidden' },
            { type: 'text', text: 'visible' }
          ]
        }
      ],
      details,
      to_line
    )
    expect(rows).toContain('visible')
    expect(rows).toContain('hidden')
  })

  it('names the file by the chat id alone', () => {
    expect(session_name(details)).toBe('abc.html')
  })

  it('names the file as sync carries a session, so the store packs it once', () => {
    expect(session_name(details)).not.toMatch(/\.gz$/)
  })

  it('names the folder sync puts the session in', () => {
    expect(session_path(details)).toBe(
      'people/+16282281824/vault/Sessions/abc.html'
    )
  })

  it("keeps one file per chat, named by the chat's first save", () => {
    localStorage.clear()
    const first = session_start('chat1', '2026-12-02T22:00:00.000Z')
    const later = session_start('chat1', '2026-12-02T23:30:00.000Z')
    expect(first).toBe('2026-12-02T22:00:00.000Z')
    expect(later).toBe(first)
    expect(session_start('chat2', '2026-12-03T08:00:00.000Z')).toBe(
      '2026-12-03T08:00:00.000Z'
    )
  })
})

describe('d9: saving a chat turn', () => {
  it('sends the whole page to the vault and reports its size', async () => {
    localStorage.clear()
    const uploads = []
    const store = { upload: async (path, data) => uploads.push({ path, data }) }
    const saved = await save_chat_session(
      chat([
        { role: 'user', content: 'make an animation' },
        { role: 'assistant', content: 'Four posters found.' }
      ]),
      { ...details, store }
    )
    expect(uploads).toHaveLength(1)
    expect(uploads[0].path).toBe('people/+16282281824/vault/Sessions/abc.html')
    expect(uploads[0].data.startsWith('<link rel="stylesheet"')).toBe(true)
    expect(uploads[0].data).toContain('Four posters found.')
    expect(saved.bytes).toBe(new TextEncoder().encode(uploads[0].data).length)
    expect(localStorage.getItem('realness.explorer.session-bytes.abc')).toBe(
      String(saved.bytes)
    )
  })

  it('uses one name for a chat saved at two different times', () => {
    expect(session_name({ id: 'abc', at: '2026-12-02T22:00:00.000Z' })).toBe(
      session_name({ id: 'abc', at: '2026-12-03T09:15:00.000Z' })
    )
  })

  it('rewrites the one file as the chat grows', async () => {
    localStorage.clear()
    const uploads = []
    const store = { upload: async (path, data) => uploads.push({ path, data }) }
    const messages = [{ role: 'user', content: 'first' }]
    const session = chat(messages)
    await save_chat_session(session, { ...details, store })
    messages.push({ role: 'assistant', content: 'second' })
    await save_chat_session(session, { ...details, store })
    expect(uploads).toHaveLength(2)
    expect(uploads[0].path).toBe(uploads[1].path)
    expect(uploads[1].data).toContain('first')
    expect(uploads[1].data).toContain('second')
  })

  it('b7: dates a chat by its messages when it has no recorded start', async () => {
    localStorage.clear()
    session_start('abc', '2026-12-03T14:52:43.724Z')
    const uploads = []
    const store = { upload: async (path, data) => uploads.push({ path, data }) }
    const messages = [
      {
        role: 'user',
        content: 'today',
        timestamp: Date.parse('2026-12-15T22:10:00.000Z')
      }
    ]
    await save_chat_session(chat(messages), { ...details, store })
    expect(uploads[0].path).toBe('people/+16282281824/vault/Sessions/abc.html')
    expect(uploads[0].data).toContain(
      'itemprop="timestamp">"2026-12-15T22:10:00.000Z"<'
    )
    expect(uploads[0].data).not.toContain('2026-12-03T14:52:43.724Z')
  })

  it('b7: /new starts a new session file with its own time', async () => {
    localStorage.clear()
    const uploads = []
    const store = { upload: async (path, data) => uploads.push({ path, data }) }
    const message = [
      {
        role: 'user',
        content: 'new chat',
        timestamp: Date.parse('2026-12-15T23:05:00.000Z')
      }
    ]
    await save_chat_session(chat(message), { ...details, store })
    const started = new_chat_session(
      'realness-explorer-abc',
      '2026-12-15T23:00:00.000Z'
    )
    await save_chat_session(chat(message), { ...details, store })
    await save_chat_session(chat(message), { ...details, store })
    expect(uploads).toHaveLength(3)
    expect(uploads[0].path).toBe('people/+16282281824/vault/Sessions/abc.html')
    expect(uploads[1].path).toBe(
      `people/+16282281824/vault/Sessions/${started.id}.html`
    )
    expect(uploads[1].path).not.toBe(uploads[0].path)
    expect(uploads[1].data).toContain(
      'itemprop="timestamp">"2026-12-15T23:00:00.000Z"<'
    )
    expect(uploads[2].path).toBe(uploads[1].path)
  })

  it('sends nothing with no owner or no sync', async () => {
    localStorage.clear()
    const store = { upload: async () => expect.unreachable?.('not called') }
    expect(
      await save_chat_session(chat([{ role: 'user', content: 'x' }]), {
        at: details.at,
        store
      })
    ).toBeNull()
    expect(
      await save_chat_session(chat([{ role: 'user', content: 'x' }]), {
        ...details,
        store: null
      })
    ).toBeNull()
  })

  it('sends nothing for an empty chat', async () => {
    localStorage.clear()
    const store = { upload: async () => expect.unreachable?.('not called') }
    expect(await save_chat_session(chat([]), { ...details, store })).toBeNull()
  })
})
