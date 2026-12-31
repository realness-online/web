import { describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AsConversation from '@/components/chat/as-conversation.vue'
import { message_html } from '@/utils/message-markdown'

vi.mock('@/utils/chat-parts', () => ({ create_parts: () => () => {} }))
vi.mock('@/utils/message-markdown', async real => {
  const actual = await real()
  return { ...actual, message_html: vi.fn(actual.message_html) }
})

const fake_chat = (overrides = {}) => ({
  messages: ref([]),
  draft: ref(''),
  status: ref(''),
  working: ref(false),
  send: vi.fn(),
  ...overrides
})

describe('thinking text', () => {
  it('shows the Thinking block as soon as a turn starts', () => {
    const chat = fake_chat({
      messages: ref([{ sender: 'Realness', text: '', thinking: '' }]),
      working: ref(true)
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    expect(wrapper.find('details[data-thinking]').exists()).toBe(true)
    expect(wrapper.get('details[data-thinking] summary').text()).toBe(
      'Thinking'
    )
    wrapper.unmount()
  })
  it('marks the thinking block active only while its turn runs', async () => {
    const working = ref(true)
    const chat = fake_chat({
      messages: ref([{ sender: 'Realness', text: '', thinking: 'hm' }]),
      working
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const block = () => wrapper.get('details[data-thinking]')
    expect(block().attributes('data-active')).toBeDefined()
    working.value = false
    await wrapper.vm.$nextTick()
    expect(block().attributes('data-active')).toBeUndefined()
    wrapper.unmount()
  })
  it('shows and hides every thinking block from one key command', async () => {
    const commands = new Map()
    const key_commands = {
      register_handler: (command, config) => commands.set(command, config),
      unregister_handler: command => commands.delete(command)
    }
    const chat = fake_chat({
      messages: ref([
        { sender: 'Realness', text: 'answer', thinking: 'a thought' }
      ])
    })
    const wrapper = mount(AsConversation, {
      props: { chat },
      global: { provide: { 'key-commands': key_commands } }
    })
    const details = wrapper.get('details[data-thinking]')
    expect(details.attributes('open')).toBeUndefined()
    commands.get('view::Toggle_Thinking').handler()
    await wrapper.vm.$nextTick()
    expect(details.attributes('open')).toBeDefined()
    commands.get('view::Toggle_Thinking').handler()
    await wrapper.vm.$nextTick()
    expect(details.attributes('open')).toBeUndefined()
    wrapper.unmount()
    expect(commands.has('view::Toggle_Thinking')).toBe(false)
  })
})

describe('slash button', () => {
  it('starts a command on an empty draft, then hides', async () => {
    const chat = fake_chat()
    const wrapper = mount(AsConversation, { props: { chat } })
    await wrapper.get('button[data-slash]').trigger('click')
    expect(chat.draft.value).toBe('/')
    expect(wrapper.find('button[data-slash]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('thinking button', () => {
  it('n5: shows by the jump button only while thinking is open, and hides it', async () => {
    const chat = fake_chat({
      messages: ref([
        { sender: 'Realness', text: 'one', thinking: 'first thought' },
        { sender: 'Realness', text: 'two', thinking: 'second thought' }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const toggle = () => wrapper.find('button[data-thinking-toggle]')
    expect(toggle().exists()).toBe(false)
    await wrapper.get('details[data-thinking] summary').trigger('click')
    wrapper.get('details[data-thinking]').element.open = true
    await wrapper.get('details[data-thinking]').trigger('toggle')
    const button = wrapper.get(
      'nav[aria-label="Chat controls"] button[data-thinking-toggle]'
    )
    expect(button.attributes('aria-label')).toBe('Hide thinking')
    expect(button.find('svg').exists()).toBe(true)
    await button.trigger('click')
    const open = wrapper
      .findAll('details[data-thinking]')
      .map(details => details.attributes('open'))
    expect(open).toEqual([undefined, undefined])
    expect(toggle().exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('conversation input', () => {
  it('suggests commands for a slash, and a click sends the pick', async () => {
    const chat = fake_chat()
    const wrapper = mount(AsConversation, { props: { chat } })
    expect(wrapper.find('menu').exists()).toBe(false)
    expect(wrapper.get('textarea').attributes('placeholder')).toBeUndefined()
    chat.draft.value = '/th'
    await wrapper.vm.$nextTick()
    const buttons = wrapper.findAll('menu button')
    expect(buttons.map(button => button.text())).toEqual([
      '/thinking Show or set the thinking level'
    ])
    await buttons[0].trigger('click')
    expect(chat.draft.value).toBe('/thinking ')
    expect(chat.send).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('keeps the draft on a computer when focus leaves', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const chat = fake_chat()
    const wrapper = mount(AsConversation, { props: { chat } })
    chat.draft.value = 'o'
    await wrapper.get('textarea').trigger('focusout', { relatedTarget: null })
    expect(chat.send).not.toHaveBeenCalled()
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('sends when the phone keyboard closes, and keeps the draft when focus moves on', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const chat = fake_chat()
    const wrapper = mount(AsConversation, { props: { chat } })
    const field = wrapper.get('textarea')
    chat.draft.value = 'o'
    await field.trigger('focusout', { relatedTarget: document.body })
    expect(chat.send).not.toHaveBeenCalled()
    chat.draft.value = '  '
    await field.trigger('focusout', { relatedTarget: null })
    expect(chat.send).not.toHaveBeenCalled()
    chat.draft.value = '/'
    await field.trigger('focusout', { relatedTarget: null })
    chat.draft.value = '/th'
    await field.trigger('focusout', { relatedTarget: null })
    expect(chat.send).not.toHaveBeenCalled()
    chat.draft.value = 'o'
    await field.trigger('focusout', { relatedTarget: null })
    expect(chat.send).toHaveBeenCalledOnce()
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('sends from a phone return key and shows it as Send', async () => {
    const chat = fake_chat()
    const wrapper = mount(AsConversation, { props: { chat } })
    const field = wrapper.get('textarea')
    expect(field.attributes('enterkeyhint')).toBe('send')
    chat.draft.value = 'hi'
    await field.trigger('keydown', { key: 'Enter', isComposing: true })
    const press = new InputEvent('beforeinput', {
      inputType: 'insertLineBreak',
      cancelable: true
    })
    field.element.dispatchEvent(press)
    expect(chat.send).toHaveBeenCalledOnce()
    expect(press.defaultPrevented).toBe(true)
    await field.trigger('keydown', { key: 'Enter', shiftKey: true })
    field.element.dispatchEvent(
      new InputEvent('beforeinput', {
        inputType: 'insertLineBreak',
        cancelable: true
      })
    )
    expect(chat.send).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('keeps the input open while another tab has the chat', async () => {
    const chat = fake_chat({ taken: ref(true), take_back: vi.fn() })
    const wrapper = mount(AsConversation, { props: { chat } })
    expect(wrapper.get('textarea').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('steps through earlier inputs with the arrows and returns to the draft', async () => {
    const chat = fake_chat({
      messages: ref([
        { sender: 'You', text: 'first' },
        { sender: 'Realness', text: 'reply' },
        { sender: 'You', text: 'second' }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const field = wrapper.get('textarea')
    chat.draft.value = 'half'
    await field.trigger('keydown', { key: 'ArrowUp' })
    expect(chat.draft.value).toBe('second')
    await field.trigger('keydown', { key: 'ArrowUp' })
    expect(chat.draft.value).toBe('first')
    await field.trigger('keydown', { key: 'ArrowUp' })
    expect(chat.draft.value).toBe('first')
    await field.trigger('keydown', { key: 'ArrowDown' })
    expect(chat.draft.value).toBe('second')
    await field.trigger('keydown', { key: 'ArrowDown' })
    expect(chat.draft.value).toBe('half')
    wrapper.unmount()
  })

  it('leaves the arrows alone inside a multiline draft', async () => {
    const chat = fake_chat({ messages: ref([{ sender: 'You', text: 'old' }]) })
    const wrapper = mount(AsConversation, { props: { chat } })
    const field = wrapper.get('textarea')
    chat.draft.value = 'one\ntwo'
    await wrapper.vm.$nextTick()
    field.element.setSelectionRange(6, 6)
    await field.trigger('keydown', { key: 'ArrowUp' })
    expect(chat.draft.value).toBe('one\ntwo')
    wrapper.unmount()
  })

  it('folds reasoning into a Thinking block above the answer', () => {
    const chat = fake_chat({
      messages: ref([
        { sender: 'Realness', text: 'Answer.', thinking: 'Weigh it.' },
        { sender: 'Realness', text: 'Plain.' }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const items = wrapper.findAll('li')
    expect(items[0].get('details[data-thinking]').attributes('open')).toBe(
      undefined
    )
    expect(items[0].get('details summary').text()).toBe('Thinking')
    expect(items[0].get('details p').text()).toBe('Weigh it.')
    expect(items[1].find('details').exists()).toBe(false)
    wrapper.unmount()
  })

  it('opens and closes every Thinking block together', async () => {
    const chat = fake_chat({
      messages: ref([
        { sender: 'Realness', text: 'One.', thinking: 'a' },
        { sender: 'Realness', text: 'Two.', thinking: 'b' }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const [first, second] = wrapper.findAll('details[data-thinking]')
    first.element.open = true
    await first.trigger('toggle')
    expect(second.element.open).toBe(true)
    second.element.open = false
    await second.trigger('toggle')
    expect(first.element.open).toBe(false)
    wrapper.unmount()
  })

  it('keeps the field focused when a command is picked', async () => {
    const chat = fake_chat({ draft: ref('/') })
    const wrapper = mount(AsConversation, { props: { chat } })
    const event = new MouseEvent('mousedown', { cancelable: true })
    wrapper.find('menu button').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('completes the first matching command with Tab', async () => {
    const chat = fake_chat({ draft: ref('/up') })
    const wrapper = mount(AsConversation, { props: { chat } })
    await wrapper.find('textarea').trigger('keydown', { key: 'Tab' })
    expect(chat.draft.value).toBe('/upstream')
  })

  it('adds a line on Shift+Return and sends on Return', async () => {
    const send = vi.fn()
    const wrapper = mount(AsConversation, {
      props: { chat: fake_chat({ send, draft: ref('hi') }) }
    })
    const box = wrapper.find('textarea')
    await box.trigger('keydown', { key: 'Enter', shiftKey: true })
    await box.trigger('keydown', { key: 'Enter', metaKey: true })
    await box.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(send).not.toHaveBeenCalled()
    await box.trigger('keydown', { key: 'Enter' })
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('continue', () => {
  it('sends "continue" on Shift+Option+Return and keeps the draft', async () => {
    const draft = ref('half a thought')
    const sent = []
    const send = vi.fn(async () => {
      sent.push(draft.value)
      await Promise.resolve()
      draft.value = ''
    })
    const wrapper = mount(AsConversation, {
      props: { chat: fake_chat({ send, draft }) }
    })
    await wrapper
      .find('textarea')
      .trigger('keydown', { key: 'Enter', shiftKey: true, altKey: true })
    await flushPromises()
    expect(sent).toEqual(['continue'])
    expect(draft.value).toBe('half a thought')
  })
})

describe('typing', () => {
  it('parses no message again on a key press', async () => {
    const chat = fake_chat({
      messages: ref([
        { sender: 'You', text: 'hi' },
        { sender: 'Realness', text: 'hello' }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    message_html.mockClear()
    await wrapper.get('textarea').setValue('a')
    await wrapper.get('textarea').setValue('ab')
    expect(message_html).not.toHaveBeenCalled()
  })
})

describe('streaming', () => {
  it('keeps one parsed copy per turn, not one per partial reply', async () => {
    const messages = ref([{ sender: 'Realness', text: 'a' }])
    const wrapper = mount(AsConversation, {
      props: { chat: fake_chat({ messages }) }
    })
    for (const text of ['ab', 'abc']) {
      messages.value = [{ sender: 'Realness', text }]
      await wrapper.vm.$nextTick()
    }
    message_html.mockClear()
    messages.value = [{ sender: 'Realness', text: 'a' }]
    await wrapper.vm.$nextTick()
    expect(message_html).toHaveBeenCalledWith('a')
  })
})

describe('last reply time', () => {
  it('shows how long ago the last reply came, and on no other', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T15:00:00Z') })
    const at = Date.parse('2026-12-27T14:45:00Z')
    const chat = fake_chat({
      messages: ref([
        { sender: 'Realness', text: 'Old', at: at - 60_000 },
        { sender: 'You', text: 'Hi' },
        { sender: 'Realness', text: 'Hello', at }
      ])
    })
    const wrapper = mount(AsConversation, { props: { chat } })
    const times = wrapper.findAll('time[itemprop="dateCreated"]')
    expect(times).toHaveLength(1)
    expect(times[0].text()).toBe('15 minutes ago')
    expect(times[0].attributes('datetime')).toBe('2026-12-27T14:45:00.000Z')
    wrapper.unmount()
    vi.useRealTimers()
  })
})
