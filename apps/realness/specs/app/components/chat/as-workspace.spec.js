import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import {
  enableAutoUnmount as enable_auto_unmount,
  flushPromises as flush_promises,
  mount
} from '@vue/test-utils'
import { reactive } from 'vue'

const mock_route = reactive({ query: {} })
vi.mock('vue-router', () => ({
  useRoute: () => mock_route,
  useRouter: () => ({ push: vi.fn() })
}))
vi.mock('@/utils/explorer', () => ({
  take_fresh_note: () => null,
  fresh: vi.fn(async () => false),
  ask: vi.fn(async () => ({ text: 'Batman lives in Gotham' })),
  history: vi.fn(async () => []),
  stop: vi.fn(async () => {}),
  command: vi.fn(),
  take_back: vi.fn(),
  watch_owner: vi.fn(() => () => {}),
  follow: vi.fn(() => () => {})
}))
vi.mock('@/utils/serverless', async () => {
  const { ref } = await import('vue')
  return {
    current_user: ref({ uid: 'person-1', getIdToken: async () => 'id.token' }),
    me: ref({ name: 'Scott' })
  }
})

import AsWorkspace from '@/components/chat/as-workspace.vue'
import { use_key_commands } from '@/use/key-commands'
import { use_home_view } from '@/use/home-view'
import { home_view } from '@/utils/preference'
import { current_user } from '@/utils/serverless'

let calls
const set_working = vi.fn()
before_each(() => {
  vi.stubEnv('MODE', 'development')
  mock_route.query = {}
  mock_route.path = undefined
  current_user.value = { uid: 'person-1', getIdToken: async () => 'id.token' }
  home_view.value = 'thoughts'
  use_home_view().wide.value = true
  calls = []
  set_working.mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push(url)
      if (url.endsWith('/v1/startup')) {
        const payload = JSON.parse(init.body)
        return new Response(
          `${JSON.stringify({ type: 'actor-ready', actor_id: payload.actor ?? 'a-mine00000000', startup_id: payload.startup_id ?? 'startup-test', created: false })}\n`
        )
      }
      if (url.endsWith('/chat/events'))
        return new Response(
          `${JSON.stringify({ type: 'history', messages: [] })}\n`
        )
      return new Response(
        JSON.stringify({ actors: [{ id: 'a-mine00000000' }], warn: null })
      )
    })
  )
})

after_each(() => {
  home_view.value = 'thoughts'
  document.body.replaceChildren()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

enable_auto_unmount(after_each)

let key_commands
const open = async () => {
  key_commands = use_key_commands()
  const page = mount(AsWorkspace, {
    attachTo: document.body,
    global: {
      provide: { 'key-commands': key_commands, set_working },
      stubs: {
        AsTui: {
          name: 'AsTui',
          props: ['actor', 'finding', 'problem', 'progress'],
          template: '<section><slot /></section>'
        },
        'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })
  await flush_promises()
  return page
}

const press = init =>
  window.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, ...init }))

describe('@/components/chat/as-workspace', () => {
  it('streams startup to the terminal while chat already takes input', async () => {
    mock_route.path = '/terminal'
    home_view.value = 'chat-tui'
    let controller
    fetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(value) {
            controller = value
          }
        })
      )
    )
    const page = await open()
    const stage = {
      type: 'startup-stage',
      startup_id: 'startup-test',
      actor_id: 'a-mine00000000',
      stage: 'restoring_files',
      state: 'starting',
      elapsed_ms: 8400
    }
    controller.enqueue(new TextEncoder().encode(`${JSON.stringify(stage)}\n`))
    await flush_promises()
    const terminal = page.findComponent({ name: 'AsTui' })
    expect(terminal.props('actor')).toBe(null)
    expect(terminal.props('progress').stage).toBe('restoring_files')
    expect(page.get('#chat-panel [role="status"]').text()).toBe('')
    expect(page.find('#chat-panel textarea').exists()).toBe(true)
    controller.enqueue(
      new TextEncoder().encode(
        `${JSON.stringify({ type: 'actor-ready', startup_id: 'startup-test', actor_id: 'a-mine00000000', created: false })}\n`
      )
    )
    controller.close()
    await flush_promises()
    expect(terminal.props('actor')).toBe('a-mine00000000')
    expect(page.find('textarea').exists()).toBe(true)
  })

  it('Retry rejoins a dropped progress stream rather than starting another operation', async () => {
    mock_route.path = '/terminal'
    fetch.mockResolvedValueOnce(
      new Response(
        `${JSON.stringify({ type: 'startup-stage', startup_id: 'startup-test', stage: 'starting_actor', state: 'starting', elapsed_ms: 100 })}\n`
      )
    )
    const page = await open()
    const terminal = page.findComponent({ name: 'AsTui' })
    expect(terminal.props('problem')).toContain('ended before')
    terminal.vm.$emit('retry')
    await flush_promises()
    const starts = fetch.mock.calls.filter(([url]) =>
      url.endsWith('/v1/startup')
    )
    expect(starts).toHaveLength(2)
    expect(JSON.parse(starts[1][1].body)).toEqual({
      startup_id: 'startup-test'
    })
    expect(terminal.props('actor')).toBe('a-mine00000000')
  })

  it('keeps terminal failure and retry separate from a working browser conversation', async () => {
    mock_route.path = '/'
    home_view.value = 'chat-thoughts'
    let finish
    fetch.mockImplementationOnce(
      () =>
        new Promise(done => {
          finish = done
        })
    )
    const page = await open()
    const terminal = page.findComponent({ name: 'AsTui' })
    terminal.vm.$emit('retry')
    await flush_promises()
    expect(terminal.props('finding')).toBe(true)
    expect(set_working).toHaveBeenLastCalledWith(true)
    // box6: 502 is start-in-progress now, so use a genuine gateway failure.
    finish(new Response('halo unreachable', { status: 500 }))
    await flush_promises()
    expect(terminal.props('finding')).toBe(false)
    expect(terminal.props('problem')).toBe('halo unreachable')
    expect(set_working).toHaveBeenLastCalledWith(false)
    expect(page.find('#chat-panel [role="alert"]').exists()).toBe(false)
    expect(
      page.find('#chat-panel section[aria-label="Connection status"]').exists()
    ).toBe(false)
    await page.get('#chat-panel textarea').setValue('Who is Batman?')
    await page.get('#chat-panel form').trigger('submit')
    await flush_promises()
    expect(page.get('#chat-panel ol').text()).toContain(
      'Batman lives in Gotham'
    )
    terminal.vm.$emit('retry')
    await flush_promises()
    expect(terminal.props('actor')).toBe('a-mine00000000')
    expect(terminal.props('problem')).toBe('')
    expect(page.get('#chat-panel ol').text()).toContain(
      'Batman lives in Gotham'
    )
  })

  it('chat follows the terminal actor once it is ready', async () => {
    mock_route.path = '/terminal'
    home_view.value = 'chat-tui'
    await open()
    await new Promise(resolve => setTimeout(resolve, 0))
    await flush_promises()
    expect(calls.some(url => url.endsWith('/chat/events'))).toBe(true)
  })

  it('chat alone leaves the halo asleep; the terminal wakes it once', async () => {
    await open()
    expect(calls).toHaveLength(0)
    key_commands.run_command('view::Toggle_Chat')
    await flush_promises()
    expect(home_view.value).toBe('chat-thoughts')
    expect(calls.filter(url => url.endsWith('/v1/startup'))).toHaveLength(0)
    key_commands.run_command('view::Layout_Tui')
    await flush_promises()
    expect(calls.filter(url => url.endsWith('/v1/startup'))).toHaveLength(1)
    key_commands.run_command('view::Layout_Chat_Tui')
    await flush_promises()
    expect(calls.filter(url => url.endsWith('/v1/startup'))).toHaveLength(1)
  })

  for (const [path, saved, expected] of [
    ['/', 'chat-thoughts', 'chat-thoughts'],
    ['/', 'thoughts', 'thoughts'],
    ['/terminal', 'chat-tui', 'chat-tui'],
    ['/terminal', 'tui', 'tui']
  ]) {
    it(`preserves saved ${saved} when reloading ${path}`, async () => {
      mock_route.path = path
      home_view.value = saved
      const page = await open()
      expect(home_view.value).toBe(expected)
      page.unmount()
      await open()
      expect(home_view.value).toBe(expected)
    })
  }

  it('keeps chat open across a reload where sign-in arrives after mount', async () => {
    mock_route.path = '/'
    current_user.value = null
    home_view.value = 'chat-thoughts'
    await open()
    expect(home_view.value).toBe('chat-thoughts')
    current_user.value = { uid: 'person-1', getIdToken: async () => 'id.token' }
    await flush_promises()
    expect(home_view.value).toBe('chat-thoughts')
  })

  it('a reload with chat open wakes nothing; with the terminal it wakes once', async () => {
    for (const [path, saved, wakes] of [
      ['/', 'chat-thoughts', 0],
      ['/terminal', 'chat-tui', 1]
    ]) {
      calls.length = 0
      mock_route.path = path
      current_user.value = null
      home_view.value = saved
      const page = await open()
      expect(calls).toHaveLength(0)
      current_user.value = {
        uid: 'person-1',
        getIdToken: async () => 'id.token'
      }
      await flush_promises()
      expect(calls.filter(url => url.endsWith('/v1/startup'))).toHaveLength(
        wakes
      )
      page.unmount()
    }
  })

  it('takes the actor from the address when named', async () => {
    mock_route.query = { actor: 'a-named0000000' }
    mock_route.path = '/terminal'
    home_view.value = 'tui'
    await open()
    const start = fetch.mock.calls.find(([url]) => url.endsWith('/v1/startup'))
    expect(JSON.parse(start[1].body).actor).toBe('a-named0000000')
  })

  it('registers the layouts and the chat toggle; unmounting removes them', async () => {
    const page = await open()
    key_commands.run_command('view::Layout_Tui')
    expect(home_view.value).toBe('tui')
    key_commands.run_command('view::Toggle_Chat')
    expect(home_view.value).toBe('chat-tui')
    key_commands.run_command('view::Layout_Chat')
    expect(home_view.value).toBe('chat')
    key_commands.run_command('view::Layout_Thoughts')
    expect(home_view.value).toBe('thoughts')
    page.unmount()
    expect(key_commands.command_handlers.has('view::Layout_Tui')).toBe(false)
  })

  it('Option+Tab switches inputs; Tab and Shift+Tab stay with Pi', async () => {
    mock_route.path = '/'
    const page = await open()
    home_view.value = 'chat-tui'
    await flush_promises()
    const pane = document.createElement('section')
    pane.id = 'tui-pane'
    pane.innerHTML = '<canvas tabindex="0"></canvas>'
    document.body.append(pane)
    const input = page.get('textarea').element
    const canvas = pane.querySelector('canvas')
    const terminal_key = vi.fn()
    window.addEventListener('keydown', terminal_key)
    const option_tab = () =>
      new KeyboardEvent('keydown', {
        key: 'Tab',
        code: 'Tab',
        altKey: true,
        bubbles: true,
        cancelable: true
      })
    try {
      input.focus()
      for (const target of [canvas, input]) {
        document.activeElement.dispatchEvent(option_tab())
        expect(document.activeElement).toBe(target)
      }
      expect(terminal_key).not.toHaveBeenCalled()
      canvas.focus()
      for (const shiftKey of [false, true]) {
        const tab = new KeyboardEvent('keydown', {
          key: 'Tab',
          code: 'Tab',
          shiftKey,
          bubbles: true,
          cancelable: true
        })
        canvas.dispatchEvent(tab)
        expect(tab.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(canvas)
      }
      expect(terminal_key).toHaveBeenCalledTimes(2)
      home_view.value = 'chat'
      await flush_promises()
      const alone = option_tab()
      input.dispatchEvent(alone)
      expect(alone.defaultPrevented).toBe(false)
    } finally {
      window.removeEventListener('keydown', terminal_key)
      pane.remove()
      page.unmount()
    }
  })

  it('Tab from chat while the terminal has not drawn leaves focus in chat', async () => {
    mock_route.path = '/'
    const page = await open()
    home_view.value = 'chat-tui'
    await flush_promises()
    const input = page.get('textarea').element
    input.focus()
    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      code: 'Tab',
      bubbles: true,
      cancelable: true
    })
    expect(() => input.dispatchEvent(tab)).not.toThrow()
    expect(tab.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(input)
    page.unmount()
  })

  it('opens chat alone and terminal beside it through their views', async () => {
    const page = await open()
    home_view.value = 'chat'
    await flush_promises()
    expect(home_view.value).toBe('chat')
    expect(page.get('#chat-panel').attributes('data-alone')).toBeDefined()
    mock_route.path = '/terminal'
    await flush_promises()
    expect(home_view.value).toBe('chat-tui')
    key_commands.run_command('view::Toggle_Chat')
    expect(home_view.value).toBe('tui')
    mock_route.path = '/'
    await flush_promises()
    expect(home_view.value).toBe('thoughts')
  })

  it('toggles chat on every page', async () => {
    mock_route.path = '/'
    const page = await open()
    key_commands.run_command('view::Toggle_Chat')
    expect(home_view.value).toBe('chat-thoughts')
    await page.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(home_view.value).toBe('thoughts')

    mock_route.path = '/terminal'
    await flush_promises()
    expect(page.get('button[data-chat-toggle]').element.disabled).toBe(false)
    key_commands.run_command('view::Toggle_Chat')
    expect(home_view.value).toBe('chat-tui')
    key_commands.run_command('view::Toggle_Chat')
    expect(home_view.value).toBe('tui')
  })

  it('gives the terminal the same header as every other view', async () => {
    mock_route.path = '/terminal'
    const page = await open()
    const header = page.get('nav[aria-label="Site"]')
    expect(header.findAll('button[data-chat-toggle]')).toHaveLength(1)
    expect(page.find('button[data-side-toggle]').exists()).toBe(false)
    expect(header.get('a[aria-label="Realness home"]').attributes('href')).toBe(
      '/'
    )
    expect(page.find('nav[aria-label="Terminal"]').exists()).toBe(false)
  })

  it('closes chat on the terminal view without hiding the terminal', async () => {
    mock_route.path = '/terminal'
    home_view.value = 'chat-tui'
    const page = await open()
    await page.get('#chat-panel button[data-chat-toggle]').trigger('click')
    expect(home_view.value).toBe('tui')
    expect(
      page.find('nav[aria-label="Site"] button[data-chat-toggle]').exists()
    ).toBe(true)
  })

  it('does not offer a terminal switch beside chat on Thoughts', async () => {
    mock_route.path = '/'
    const page = await open()
    key_commands.run_command('view::Toggle_Chat')
    await flush_promises()
    expect(home_view.value).toBe('chat-thoughts')
    expect(page.find('button[data-side-toggle]').exists()).toBe(false)
  })

  it('ignores TUI layouts on a narrow screen', async () => {
    use_home_view().wide.value = false
    await open()
    key_commands.run_command('view::Layout_Tui')
    expect(home_view.value).toBe('thoughts')
  })
})
