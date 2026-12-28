import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { ref } from 'vue'
import { use_chat } from '@/use/chat'
import { ask, fresh, history, stop, command } from '@/utils/explorer'
import { send_chat, watch_chat } from '@/utils/chat'

vi.mock('@/utils/serverless', () => ({
  current_user: { value: { uid: 'person-1', getIdToken: async () => 'bearer' } }
}))
vi.mock('@/utils/explorer', () => ({
  take_fresh_note: () => null,
  fresh: vi.fn(async () => false),
  ask: vi.fn(),
  history: vi.fn(async () => []),
  stop: vi.fn(async () => {}),
  command: vi.fn(),
  take_back: vi.fn(),
  watch_owner: vi.fn(() => () => {}),
  follow: vi.fn(() => () => {})
}))
vi.mock('@/utils/chat', () => ({
  watch_chat: vi.fn(async () => []),
  send_chat: vi.fn(),
  chat_warning: vi.fn(async () => null),
  readable_error: text => text
}))

after_each(() => vi.clearAllMocks())

describe('browser chat during actor startup', () => {
  it('keeps browser ownership and history when the terminal actor becomes available', async () => {
    ask.mockResolvedValueOnce({ text: 'I remember the plan' })
    ask.mockResolvedValueOnce({ text: 'Still the same conversation' })
    const actor = ref(null)
    const chat = use_chat(actor)
    chat.draft.value = 'Remember our plan'
    await chat.send()
    actor.value = 'ready-actor'
    history.mockResolvedValueOnce([
      { role: 'user', text: 'Remember our plan' },
      { role: 'assistant', text: 'I remember the plan' }
    ])
    await chat.watch()
    chat.draft.value = 'Where are we?'
    await chat.send()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(watch_chat).not.toHaveBeenCalled()
    expect(send_chat).not.toHaveBeenCalled()
    expect(chat.messages.value.map(message => message.text)).toEqual([
      'Remember our plan',
      'I remember the plan',
      'Where are we?',
      'Still the same conversation'
    ])
    await chat.stop()
  })

  it('answers through Explorer when an actor is assigned but its bridge is not ready', async () => {
    ask.mockImplementationOnce(async ({ on_delta }) => {
      on_delta('Hello')
      return { text: 'Hello' }
    })
    const changed = vi.fn()
    const chat = use_chat(ref('booting-actor'), { on_change: changed })
    chat.draft.value = 'how is it going'
    await chat.send()
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'how is it going', user_id: 'person-1' })
    )
    expect(chat.messages.value).toEqual([
      { sender: 'You', text: 'how is it going' },
      { sender: 'Realness', text: 'Hello', at: expect.any(Number) }
    ])
    expect(send_chat).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalled()
    expect(chat.waiting.value).toBe(false)
    expect(chat.working.value).toBe(false)
    expect(chat.draft.value).toBe('')
    await chat.stop()
    expect(stop).toHaveBeenCalled()
  })

  it('shows working the moment a message is sent', async () => {
    ask.mockResolvedValueOnce({ text: 'Hello' })
    const chat = use_chat(ref(null))
    chat.draft.value = 'Hi'
    const sending = chat.send()
    expect(chat.working.value).toBe(true)
    await sending
    await chat.stop()
  })

  it('clears the old conversation when the chat starts a new session', async () => {
    fresh.mockResolvedValueOnce(true)
    ask.mockResolvedValueOnce({ text: 'Hello' })
    const chat = use_chat(ref(null))
    chat.messages.value = [{ sender: 'You', text: 'old' }]
    chat.draft.value = 'Hi'
    await chat.send()
    expect(chat.messages.value.map(message => message.text)).toEqual([
      'Hi',
      'Hello'
    ])
    await chat.stop()
  })

  it('sends a draft once when Enter and blur both fire before it clears', async () => {
    ask.mockResolvedValueOnce({ text: 'Hello' })
    const chat = use_chat(ref(null))
    chat.draft.value = 'Why will the dashboard not load'
    await Promise.all([chat.send(), chat.send(), chat.send()])
    expect(ask).toHaveBeenCalledTimes(1)
    expect(
      chat.messages.value.filter(message => message.sender === 'You')
    ).toHaveLength(1)
    await chat.stop()
  })

  it('runs chat commands against Durable instead of terminal Pi', async () => {
    command.mockResolvedValueOnce({ text: 'New session' })
    const chat = use_chat(ref('terminal-actor'))
    chat.messages.value = [{ sender: 'You', text: 'previous' }]
    chat.draft.value = '/new'
    await chat.send()
    expect(command).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'new', user_id: 'person-1' })
    )
    expect(chat.messages.value).toEqual([])
    expect(send_chat).not.toHaveBeenCalled()
    expect(watch_chat).not.toHaveBeenCalled()
    await chat.stop()
  })

  it('shows a failed browser operation and retains the conversation', async () => {
    ask.mockRejectedValueOnce(new Error('VM unavailable'))
    ask.mockResolvedValueOnce({ text: 'We can still talk' })
    const chat = use_chat(ref('terminal-actor'))
    chat.draft.value = 'Run pwd'
    await chat.send()
    expect(chat.status.value).toBe('VM unavailable')
    expect(chat.messages.value[0].text).toBe('Run pwd')
    chat.draft.value = 'Can we still talk?'
    await chat.send()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(send_chat).not.toHaveBeenCalled()
    expect(chat.messages.value.at(-1).text).toBe('We can still talk')
    await chat.stop()
  })

  it("c2: browser chat sends the plan page's folder to load before its turn", async () => {
    ask.mockResolvedValueOnce({ text: 'Archived' })
    const chat = use_chat(ref(null), {
      get_context: () => ({
        path: '/vault/+1/projects/1',
        title: 'Plan',
        note: { itemid: '/+1/projects/1', file: 'Projects/foo/index.md' }
      })
    })
    chat.draft.value = 'archive this plan'
    await chat.send()
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('archive this plan'),
        load: 'vault/Projects/foo'
      })
    )
    await chat.stop()
  })

  it('a0: a signed-in /projects reaches Explorer as the skill call', async () => {
    ask.mockResolvedValueOnce({ text: 'Planning' })
    const chat = use_chat(ref(null))
    await chat.load_pi_commands()
    chat.draft.value = '/projects plan-actors'
    await chat.send()
    expect(chat.status.value).toBe('')
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ text: '/projects plan-actors' })
    )
    await chat.stop()
  })

  it("c2: actor chat sends the plan page's folder to load before the turn", async () => {
    const chat = use_chat(ref('a-plan'), {
      follows_actor: () => true,
      get_context: () => ({
        path: '/vault/+1/projects/1',
        title: 'Plan',
        note: { itemid: '/+1/projects/1', file: 'Projects/foo/index.md' }
      })
    })
    send_chat.mockResolvedValueOnce('done')
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    chat.draft.value = 'archive this plan'
    await chat.send()
    expect(send_chat).toHaveBeenCalledWith(
      expect.anything(),
      'a-plan',
      expect.stringContaining('archive this plan'),
      { load: 'vault/Projects/foo' }
    )
    await chat.stop()
  })

  it("c3: chat that follows a plan's actor sends to its Pi, not Explorer", async () => {
    const chat = use_chat(ref('a-plan'), { follows_actor: () => true })
    send_chat.mockResolvedValueOnce('done')
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    expect(watch_chat).toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    chat.draft.value = 'how far along?'
    await chat.send()
    expect(ask).not.toHaveBeenCalled()
    expect(send_chat).toHaveBeenCalledWith(
      expect.anything(),
      'a-plan',
      expect.stringContaining('how far along?')
    )
    await chat.stop()
  })
})
