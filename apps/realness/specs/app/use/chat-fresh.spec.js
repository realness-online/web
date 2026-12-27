import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'

const { ask } = vi.hoisted(() => ({
  ask: vi.fn(async () => ({ text: 'Ok.' }))
}))

vi.mock('@/utils/serverless', () => ({
  current_user: {
    value: { uid: 'person', phoneNumber: '+1', getIdToken: async () => 'token' }
  }
}))
vi.mock('@/utils/explorer', () => ({
  ask,
  fresh: vi.fn(async () => true),
  take_fresh_note: vi.fn(() => 'remember this\nLast request: hi'),
  history: vi.fn(async () => []),
  stop: vi.fn(async () => {}),
  command: vi.fn(),
  take_back: vi.fn(),
  watch_owner: () => () => {},
  follow: () => () => {}
}))
vi.mock('@/utils/chat', () => ({
  chat_warning: vi.fn(async () => null),
  readable_error: text => text,
  run_chat_command: vi.fn(),
  send_chat: vi.fn(),
  watch_chat: vi.fn(async () => [])
}))

import { use_chat } from '@/use/chat'
import { read_contextual_message } from '@/utils/chat-context'

describe('chat fresh turn', () => {
  afterEach(() => vi.clearAllMocks())

  it('d5: sends the page context with no actors list', async () => {
    const context = { path: '/docs', title: 'Docs', text: 'Poster controls' }
    const chat = use_chat(ref(null), {
      get_context: () => context,
      follows_actor: () => false
    })
    chat.draft.value = 'What page is this?'
    await chat.send()
    const sent = read_contextual_message(ask.mock.calls[0][0].text)
    expect(sent.text).toBe('What page is this?')
    expect(sent.context).toMatchObject(context)
    expect(sent.context).not.toHaveProperty('actors')
    expect(sent.context).not.toHaveProperty('actors_error')
    chat.stop()
  })

  it('sends the remember note with the first turn of a fresh session', async () => {
    const chat = use_chat(ref(null), {
      get_context: () => ({ path: '/', title: 'Thoughts' }),
      follows_actor: () => false
    })
    chat.draft.value = 'Where were we?'
    await chat.send()
    expect(ask).toHaveBeenCalledTimes(1)
    const sent = read_contextual_message(ask.mock.calls[0][0].text)
    expect(sent.context.gap).toContain('remember this')
    expect(sent.text).toBe('Where were we?')
    chat.stop()
  })
})
