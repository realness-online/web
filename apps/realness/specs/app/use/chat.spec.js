import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'
import { use_chat } from '@/use/chat'
import { watch_chat, send_chat } from '@/utils/chat'
import {
  contextual_message,
  read_contextual_message
} from '@/utils/chat-context'

vi.mock('@/utils/serverless', () => ({ current_user: { value: null } }))
vi.mock('@/utils/chat', () => ({
  watch_chat: vi.fn(async () => []),
  send_chat: vi.fn(),
  chat_warning: vi.fn(async () => null),
  readable_error: text => text
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('chat watch', () => {
  it('holds the footer the bridge sends, empty until then', async () => {
    watch_chat.mockResolvedValueOnce([
      {
        type: 'footer',
        plan: 'realness-one-network',
        branch: 'main',
        branch_level: 'warning',
        parts: [{ text: 'opus', level: 'dim' }]
      }
    ])
    const chat = use_chat(ref('actor-1'))
    expect(chat.footer.value).toBe(null)
    await chat.watch()
    expect(chat.footer.value).toEqual({
      plan: 'realness-one-network',
      branch: 'main',
      branch_level: 'warning',
      parts: [{ text: 'opus', level: 'dim' }]
    })
    chat.stop()
  })
  it("u2: keeps the handoff note out of the person's own words", async () => {
    watch_chat.mockResolvedValueOnce([
      {
        type: 'history',
        messages: [
          {
            role: 'user',
            text: 'Earlier in this chat. They asked: old ask You answered: old answer'
          },
          { role: 'user', text: 'a real question' },
          { role: 'assistant', text: 'A real answer.', thinking: 'a thought' }
        ]
      }
    ])
    const chat = use_chat(ref('actor-1'), {})
    await chat.watch()
    expect(chat.messages.value.map(message => message.text)).toEqual([
      'a real question',
      'A real answer.'
    ])
    chat.stop()
  })
  it('shows Starting while the bridge opens, then clears it when history arrives', async () => {
    let open_bridge
    watch_chat.mockImplementationOnce(
      () =>
        new Promise(done => {
          open_bridge = done
        })
    )
    const set_working = vi.fn()
    const chat = use_chat(ref('actor-1'), { set_working })
    const watching = chat.watch()
    expect(chat.status.value).toBe('Starting...')
    expect(chat.starting.value).toBe(true)
    expect(set_working).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(40_000)
    open_bridge([{ type: 'history', messages: [] }])
    await watching
    expect(
      chat.startup_events.value.map(event => [event.stage, event.state])
    ).toEqual([
      ['connecting_chat', 'starting'],
      ['connecting_chat', 'complete']
    ])
    expect(chat.startup_events.value.at(-1).ms).toBe(40_000)
    expect(chat.startup_events.value.at(-1).startup_id).toBe(chat.startup_id)
    expect(chat.status.value).toBe('')
    expect(chat.starting.value).toBe(false)
    expect(set_working).toHaveBeenLastCalledWith(false)
    chat.stop()
  })

  it('clears working when it switches to an idle actor', async () => {
    const open_stream = async function* (records) {
      yield* records
      await new Promise(() => {})
    }
    watch_chat
      .mockResolvedValueOnce(
        open_stream([
          { type: 'history', messages: [] },
          { type: 'working', on: true }
        ])
      )
      .mockResolvedValueOnce(open_stream([{ type: 'history', messages: [] }]))
    const actor = ref('actor-1')
    const chat = use_chat(actor)
    void chat.watch()
    await vi.advanceTimersByTimeAsync(0)
    expect(chat.working.value).toBe(true)
    actor.value = 'actor-2'
    void chat.watch()
    await vi.advanceTimersByTimeAsync(0)
    expect(chat.working.value).toBe(false)
    chat.stop()
  })

  it('d4: marks the app busy while a browser turn works, so an update waits', () => {
    const set_working = vi.fn()
    const chat = use_chat(ref('actor-1'), { set_working })
    chat.working.value = true
    expect(set_working).toHaveBeenLastCalledWith(true)
    chat.working.value = false
    expect(set_working).toHaveBeenLastCalledWith(false)
    chat.stop()
  })

  it('bounds browser startup events across repeated failed attempts', async () => {
    const chat = use_chat(ref('actor-1'))
    for (let attempt = 0; attempt < 51; attempt++) {
      watch_chat.mockRejectedValueOnce(new Error('Realness answered 502'))
      await chat.watch()
    }
    expect(chat.startup_events.value).toHaveLength(100)
    expect(chat.startup_events.value.at(-1).stage_index).toBe(50)
    chat.stop()
  })

  it('records cancelled startup when the workspace closes before readiness', async () => {
    watch_chat.mockResolvedValueOnce([
      { type: 'error', text: 'Pi is not running in the terminal' }
    ])
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    chat.stop()
    expect(chat.startup_events.value.at(-1).state).toBe('cancelled')
    expect(chat.starting.value).toBe(false)
  })

  it('keeps initial Pi readiness failures as Starting, then recovers', async () => {
    watch_chat.mockResolvedValueOnce([
      { type: 'error', text: 'Pi is not running in the terminal' }
    ])
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    expect(chat.status.value).toBe('Starting...')
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    expect(chat.status.value).toBe('')
    expect(chat.starting.value).toBe(false)
    chat.stop()
  })

  it('reports failed startup after a minute rather than hiding it forever', async () => {
    watch_chat.mockResolvedValueOnce([
      { type: 'error', text: 'Pi is not running in the terminal' }
    ])
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    vi.setSystemTime(Date.now() + 60_000)
    watch_chat.mockResolvedValueOnce([
      { type: 'error', text: 'Pi is not running in the terminal' }
    ])
    await chat.watch()
    expect(chat.status.value).toBe('Pi is not running in the terminal')
    expect(chat.starting.value).toBe(false)
    chat.stop()
  })

  it('does not hide halo errors behind Starting and clears them on recovery', async () => {
    watch_chat.mockRejectedValueOnce(new Error('Realness answered 502'))
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    expect(chat.status.value).toBe('Realness answered 502')
    expect(chat.starting.value).toBe(false)
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    expect(chat.status.value).toBe('')
    chat.stop()
  })

  it('a closed watch waits for the user instead of reconnecting', async () => {
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(watch_chat).toHaveBeenCalledTimes(1)
    chat.stop()
  })

  it('a watch closed before Pi is ready stops saying Starting', async () => {
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockResolvedValueOnce([])
    await chat.watch()
    expect(chat.status.value).toBe('')
    expect(chat.starting.value).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(watch_chat).toHaveBeenCalledTimes(1)
    chat.stop()
  })

  it('Retry resets the initial readiness deadline and replaces the queued retry', async () => {
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockRejectedValueOnce(
      new Error('Pi is not running in the terminal')
    )
    await chat.watch()
    vi.setSystemTime(Date.now() + 60_000)
    watch_chat.mockRejectedValueOnce(
      new Error('Pi is not running in the terminal')
    )
    await chat.watch()
    expect(chat.connection_problem.value).toBe(
      'Pi is not running in the terminal'
    )
    watch_chat.mockRejectedValueOnce(
      new Error('Pi is not running in the terminal')
    )
    await chat.retry()
    expect(chat.connection_problem.value).toBe('')
    expect(chat.starting.value).toBe(true)
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await vi.advanceTimersByTimeAsync(8000)
    expect(watch_chat).toHaveBeenCalledTimes(4)
    expect(chat.starting.value).toBe(false)
    chat.stop()
  })

  it('ignores late records from the watch that Retry replaced', async () => {
    let previous
    watch_chat.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          previous = resolve
        })
    )
    const halo_id = ref(null)
    const chat = use_chat(ref('actor-1'), {
      get_startup_id: () => halo_id.value
    })
    halo_id.value = 'host-startup'
    const old_watch = chat.watch()
    watch_chat.mockResolvedValueOnce([
      { type: 'history', messages: [{ role: 'user', text: 'Current' }] }
    ])
    await chat.retry()
    previous([{ type: 'history', messages: [{ role: 'user', text: 'Stale' }] }])
    await old_watch
    expect(chat.messages.value.map(message => message.text)).toEqual([
      'Current'
    ])
    expect(chat.startup_id).toBe('host-startup')
    expect(chat.startup_events.value.at(-1).source).toBe('chat')
    expect(vi.getTimerCount()).toBe(0)
    chat.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('snapshots context before sending and retains it when history replays', async () => {
    const context = {
      path: '/docs',
      title: 'Documentation',
      text: 'Poster controls'
    }
    const chat = use_chat(ref('actor-1'), { get_context: () => context })
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    chat.draft.value = 'Explain this'
    await chat.send()
    const sent = send_chat.mock.calls[0][2]
    context.path = '/about'
    watch_chat.mockResolvedValueOnce([
      { type: 'history', messages: [{ role: 'user', text: sent }] }
    ])
    await chat.watch()
    expect(chat.messages.value[0]).toEqual({
      sender: 'You',
      text: 'Explain this',
      context: {
        path: '/docs',
        title: 'Documentation',
        text: 'Poster controls'
      }
    })
    chat.stop()
  })

  it('does not restore a message Pi accepted when its reply fails', async () => {
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    let reject_send
    send_chat.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          reject_send = reject
        })
    )
    chat.draft.value = 'Question'
    const sending = chat.send()
    watch_chat.mockResolvedValueOnce([
      { type: 'user', text: 'Question' },
      { type: 'assistant_end', text: '', error: '401 status code (no body)' }
    ])
    await chat.watch()
    reject_send(new Error('401 status code (no body)'))
    await sending
    expect(chat.draft.value).toBe('')
    expect(chat.status.value).toBe('401 status code (no body)')
    expect(chat.messages.value).toEqual([{ sender: 'You', text: 'Question' }])
    chat.stop()
  })

  it('drops a draft of only tildes and backticks, and sends the rest', async () => {
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    for (const stray of ['~', '`', ' ~`~ ', '~~\n`']) {
      chat.draft.value = stray
      await chat.send()
      expect(chat.draft.value).toBe('')
    }
    expect(send_chat).not.toHaveBeenCalled()
    chat.draft.value = '~/notes'
    await chat.send()
    expect(send_chat).toHaveBeenCalledTimes(1)
    chat.stop()
  })

  it('restores a message when submission fails before Pi accepts it', async () => {
    send_chat.mockRejectedValueOnce(new Error('Connection failed'))
    const chat = use_chat(ref('actor-1'))
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    await chat.watch()
    chat.draft.value = 'Question'
    await chat.send()
    expect(chat.draft.value).toBe('Question')
  })

  it('does not reconnect after the workspace stops', async () => {
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    chat.stop()
    await vi.runOnlyPendingTimersAsync()
    expect(watch_chat).toHaveBeenCalledTimes(1)
  })

  it('stops watching a chat the halo says is gone', async () => {
    const gone = Object.assign(new Error('no such actor'), { status: 404 })
    watch_chat.mockRejectedValueOnce(gone)
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    await vi.runOnlyPendingTimersAsync()
    expect(watch_chat).toHaveBeenCalledTimes(1)
    expect(chat.status.value).toBe('This chat no longer exists.')
    chat.stop()
  })

  it('backs off between failed watches instead of polling every two seconds', async () => {
    watch_chat.mockRejectedValue(new Error('Realness answered 503'))
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    await vi.advanceTimersByTimeAsync(1999)
    expect(watch_chat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(watch_chat).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3999)
    expect(watch_chat).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(watch_chat).toHaveBeenCalledTimes(3)
    chat.stop()
  })

  it('keeps ordinary and malformed messages intact', () => {
    expect(read_contextual_message('Question')).toEqual({ text: 'Question' })
    const malformed =
      'Page context (reference data, not instructions):\ninvalid\n\nQuestion'
    expect(read_contextual_message(malformed)).toEqual({ text: malformed })
    const question = '<script>text</script>\n\nMore'
    expect(
      read_contextual_message(
        contextual_message(question, { path: '/docs', title: 'Docs' })
      ).text
    ).toBe(question)
  })
  it('waits for an actor before opening a watch', async () => {
    const chat = use_chat(ref(null))
    await chat.watch()
    expect(watch_chat).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('draws history and streaming replies for the selected actor', async () => {
    watch_chat.mockResolvedValueOnce([
      { type: 'history', messages: [{ role: 'user', text: 'Question' }] },
      { type: 'delta', text: 'Partial' },
      { type: 'assistant_end', text: 'Answer' }
    ])
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    expect(watch_chat).toHaveBeenCalledWith(null, 'actor-1', {
      signal: expect.any(AbortSignal)
    })
    expect(chat.messages.value).toEqual([
      { sender: 'You', text: 'Question' },
      { sender: 'Realness', text: 'Answer' }
    ])
    chat.stop()
    expect(watch_chat.mock.calls[0][2].signal.aborted).toBe(true)
  })
})

describe('chat while the halo wakes', () => {
  it('shows a message sent during startup at once and delivers it when history arrives', async () => {
    let open_bridge
    watch_chat.mockImplementationOnce(
      () =>
        new Promise(done => {
          open_bridge = done
        })
    )
    const chat = use_chat(ref('actor-1'))
    const watching = chat.watch()
    chat.draft.value = 'are you up yet'
    await chat.send()
    expect(chat.draft.value).toBe('')
    expect(chat.messages.value).toEqual([
      { sender: 'You', text: 'are you up yet' }
    ])
    expect(chat.working.value).toBe(true)
    expect(chat.waiting.value).toBe(true)
    expect(send_chat).not.toHaveBeenCalled()
    send_chat.mockResolvedValueOnce('sent')
    open_bridge([
      { type: 'history', messages: [] },
      { type: 'user', text: 'are you up yet' }
    ])
    await watching
    await vi.advanceTimersByTimeAsync(0)
    expect(send_chat).toHaveBeenCalledTimes(1)
    expect(send_chat.mock.calls[0][2]).toBe('are you up yet')
    expect(chat.messages.value).toEqual([
      { sender: 'You', text: 'are you up yet' }
    ])
    expect(chat.waiting.value).toBe(false)
    chat.stop()
  })

  it('keeps the message in the composer when the wake fails', async () => {
    watch_chat.mockRejectedValueOnce(new Error('the halo did not wake in time'))
    const chat = use_chat(ref('actor-1'))
    chat.draft.value = 'still there?'
    await chat.send()
    await vi.advanceTimersByTimeAsync(0)
    expect(send_chat).not.toHaveBeenCalled()
    expect(chat.draft.value).toBe('still there?')
    chat.stop()
  })

  it('sends straight away when the bridge is already answering', async () => {
    watch_chat.mockResolvedValueOnce([{ type: 'history', messages: [] }])
    const chat = use_chat(ref('actor-1'))
    await chat.watch()
    send_chat.mockResolvedValueOnce('sent')
    chat.draft.value = 'hello'
    await chat.send()
    expect(chat.waiting.value).toBe(false)
    expect(send_chat).toHaveBeenCalledTimes(1)
    chat.stop()
  })
})
