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

vi.mock('@/utils/explorer', () => ({
  take_fresh_note: () => null,
  fresh: vi.fn(async () => false),
  ask: vi.fn(async () => ({ text: 'Hello' })),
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
    current_user: ref({ uid: 'person-1', getIdToken: async () => 'id.token' })
  }
})

import AsPanel from '@/components/chat/as-panel.vue'
import { ask, history, take_back, watch_owner } from '@/utils/explorer'
import { home_view, info } from '@/utils/preference'
import { use_home_view } from '@/use/home-view'
import { FILE_WAITING, announce_plan } from '@/utils/chat-plan'

const ndjson = (...records) =>
  new Response(records.map(record => `${JSON.stringify(record)}\n`).join(''), {
    headers: { 'content-type': 'application/x-ndjson' }
  })

const { mock_route, mock_push } = vi.hoisted(() => ({
  mock_route: { current: undefined },
  mock_push: vi.fn()
}))
vi.mock('@/utils/settled-user', () => ({ settled_token: async () => null }))
vi.mock('@/utils/waiting', () => ({
  WAITING_COUNT: 'realness-waiting-count',
  load_waiting: vi.fn(async () => [
    { path: 'vault/a.sh' },
    { path: 'vault/b.sh' }
  ])
}))

vi.mock('vue-router', () => ({
  useRoute: () => mock_route.current,
  useRouter: () => ({ push: mock_push })
}))

let calls
before_each(() => {
  vi.stubEnv('MODE', 'development')
  calls = []
  let watched = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async url => {
      calls.push(url)
      if (url.endsWith('/chat/events')) {
        if (watched) return new Promise(() => {})
        watched = true
        return ndjson({
          type: 'history',
          messages: [{ role: 'user', text: 'Hi' }]
        })
      }
      return new Response(JSON.stringify({ warn: null }))
    })
  )
})

after_each(() => {
  home_view.value = 'thoughts'
  info.value = false
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

enable_auto_unmount(after_each)

const open_panel = (props = { actor: 'a-mine00000000' }) =>
  mount(AsPanel, { props, global: { stubs: { RouterLink: true } } })

describe('@/components/chat/as-panel', () => {
  it('a4: goes to a plan the moment chat writes it', async () => {
    home_view.value = 'chat'
    open_panel()
    await flush_promises()
    announce_plan('/+1628/projects/1796688513000')
    expect(mock_push).toHaveBeenCalledWith(
      '/vault/+1628/projects/1796688513000'
    )
  })

  it('a5: counts waiting files on the Vault link, and says when chat adds one', async () => {
    home_view.value = 'chat'
    localStorage.me = '/+1628'
    const panel = mount(AsPanel, {
      props: { actor: null },
      global: {
        stubs: { RouterLink: { template: '<a><slot /></a>' } },
        renderStubDefaultSlot: true
      }
    })
    await flush_promises()
    globalThis.dispatchEvent(
      new CustomEvent(FILE_WAITING, { detail: 'Projects/a/run.sh' })
    )
    await flush_promises()
    expect(
      panel.find('aside[aria-label="Status"] > p[role="status"]').text()
    ).toBe('Projects/a/run.sh waits for you in Vault')
    globalThis.dispatchEvent(
      new CustomEvent('realness-waiting-count', { detail: 0 })
    )
    await flush_promises()
    expect(panel.text()).not.toContain('waits for you')
    panel.unmount()
  })

  it('places enabled info inside the chat buffer', async () => {
    home_view.value = 'chat'
    info.value = true
    const panel = mount(AsPanel, {
      props: { actor: null },
      global: {
        stubs: {
          AsFps: { template: '<aside id="fps">Info</aside>' },
          RouterLink: true
        }
      }
    })
    await flush_promises()
    expect(panel.find('aside[aria-label="Status"] > #fps').exists()).toBe(true)
  })

  it('does not mount info while chat is closed', async () => {
    home_view.value = 'thoughts'
    info.value = true
    const panel = mount(AsPanel, {
      props: { actor: null },
      global: {
        stubs: {
          AsFps: { template: '<aside id="fps">Info</aside>' },
          RouterLink: true
        }
      }
    })
    await flush_promises()
    expect(panel.find('#fps').exists()).toBe(false)
  })

  it('stays unconnected and inert while the homepage shows only thoughts', async () => {
    home_view.value = 'thoughts'
    const panel = open_panel()
    await flush_promises()
    expect(calls).toHaveLength(0)
    expect(panel.find('aside').attributes('inert')).toBeDefined()
    expect(panel.find('aside').attributes('data-open')).toBeUndefined()
  })

  it('answers in browser chat without opening the actor stream', async () => {
    home_view.value = 'chat'
    const panel = open_panel()
    await flush_promises()
    await panel.get('textarea').setValue('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(calls.some(url => url.endsWith('/chat/events'))).toBe(false)
    expect(panel.find('aside').attributes('data-open')).toBeDefined()
    expect(panel.find('aside').attributes('inert')).toBeUndefined()
    expect(panel.find('ol > li').text()).toBe('Hi')
    expect(
      panel.find('ol > li > meta[itemprop="sender"]').attributes('content')
    ).toBe('You')
  })

  const enter = (init = {}) =>
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      ...init
    })

  const open_unfocused = async () => {
    home_view.value = 'thoughts'
    const panel = mount(AsPanel, {
      attachTo: document.body,
      props: { actor: null },
      global: { stubs: { RouterLink: true } }
    })
    await flush_promises()
    home_view.value = 'chat'
    await flush_promises()
    await panel.find('#chat-panel').trigger('transitionend', {
      propertyName: 'visibility'
    })
    return panel
  }

  it('opens chat without focusing the message', async () => {
    const panel = await open_unfocused()
    expect(document.activeElement).not.toBe(panel.find('textarea').element)
    panel.unmount()
  })

  it('focuses the message on an Enter right after opening, and sends nothing', async () => {
    const panel = await open_unfocused()
    const press = enter()
    document.body.dispatchEvent(press)
    await flush_promises()
    expect(document.activeElement).toBe(panel.find('textarea').element)
    expect(press.defaultPrevented).toBe(true)
    expect(panel.findAll('ol > li')).toHaveLength(0)
    panel.unmount()
  })

  it('leaves focus alone when another key or a click comes first', async () => {
    const panel = await open_unfocused()
    document.body.dispatchEvent(enter({ key: 'a' }))
    document.body.dispatchEvent(enter())
    expect(document.activeElement).not.toBe(panel.find('textarea').element)
    home_view.value = 'thoughts'
    await flush_promises()
    home_view.value = 'chat'
    await flush_promises()
    window.dispatchEvent(new Event('pointerdown'))
    document.body.dispatchEvent(enter())
    expect(document.activeElement).not.toBe(panel.find('textarea').element)
    panel.unmount()
  })

  it('leaves Option+Enter and Shift+Enter alone', async () => {
    const panel = await open_unfocused()
    document.body.dispatchEvent(enter({ shiftKey: true }))
    expect(document.activeElement).not.toBe(panel.find('textarea').element)
    panel.unmount()
  })

  it('does not connect chat when a terminal actor becomes available', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    await panel.setProps({ actor: 'a-mine00000000' })
    await flush_promises()
    expect(calls).toHaveLength(0)
    expect(panel.find('textarea').exists()).toBe(true)
  })

  it('connects to the terminal actor Pi when chat follows the actor', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null, follows_actor: true })
    await flush_promises()
    expect(calls.some(url => url.endsWith('/chat/events'))).toBe(false)
    await panel.setProps({ actor: 'a-mine00000000' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await flush_promises()
    expect(calls.some(url => url.endsWith('/chat/events'))).toBe(true)
  })

  it('does not show terminal errors or a terminal retry inside chat', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null, problem: 'Realness answered 502' })
    await flush_promises()
    expect(panel.find('[role="alert"]').exists()).toBe(false)
    expect(panel.find('section[aria-label="Connection status"]').exists()).toBe(
      false
    )
    expect(panel.find('textarea').exists()).toBe(true)
  })

  it('looks ready while the terminal starts', async () => {
    home_view.value = 'chat'
    const panel = open_panel({
      actor: 'a-mine00000000',
      startup_id: 'host-startup'
    })
    await flush_promises()
    expect(panel.find('textarea').exists()).toBe(true)
    expect(panel.find('section[aria-label="Connection status"]').exists()).toBe(
      false
    )
    expect(panel.get('[role="status"]').text()).toBe('')
    expect(calls).toHaveLength(0)
  })

  it('shows a browser model failure and leaves its message available to retry', async () => {
    home_view.value = 'chat'
    ask.mockRejectedValueOnce(new Error('Model connection failed'))
    const panel = open_panel()
    await panel.get('textarea').setValue('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(panel.get('[role="status"]').text()).toBe('Model connection failed')
    expect(panel.get('textarea').element.value).toBe('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(panel.get('ol').text()).toContain('Hello')
  })

  it('marks the page root while chat is open, beside the page or alone', async () => {
    const root = document.documentElement
    use_home_view().wide.value = true
    home_view.value = 'chat-thoughts'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(root.hasAttribute('data-chat-open')).toBe(true)
    expect(root.hasAttribute('data-chat-beside')).toBe(true)
    home_view.value = 'chat'
    await flush_promises()
    expect(root.hasAttribute('data-chat-beside')).toBe(false)
    panel.unmount()
    expect(root.hasAttribute('data-chat-open')).toBe(false)
    use_home_view().wide.value = false
  })

  it('names the plan from the page when no actor sends one', async () => {
    const section = document.createElement('section')
    section.setAttribute('aria-label', 'Current page')
    section.innerHTML = '<article aria-label="Pi footer in chat"></article>'
    document.body.append(section)
    mock_route.current = { path: '/plan', hash: '#/projects/1' }
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(panel.get('form[data-chat] p[data-place] [data-plan]').text()).toBe(
      'Pi footer in chat'
    )
    section.remove()
    mock_route.current = undefined
  })

  it('names the plan once a reloaded page finishes loading', async () => {
    mock_route.current = { path: '/plan', hash: '' }
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(panel.find('[data-plan]').exists()).toBe(false)
    const section = document.createElement('section')
    section.setAttribute('aria-label', 'Current page')
    section.innerHTML = '<article aria-label="Late plan"></article>'
    document.body.append(section)
    await flush_promises()
    expect(panel.get('[data-plan]').text()).toBe('Late plan')
    panel.unmount()
    section.remove()
    mock_route.current = undefined
  })

  it('titles the chat page', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(panel.get('aside#chat-panel > header > h1').text()).toBe('Chat')
  })

  it('keeps the status box empty until it has something to say', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(
      panel.get('aside#chat-panel > aside[aria-label="Status"]').text()
    ).toBe('')
    ask.mockRejectedValueOnce(new Error('Model connection failed'))
    await panel.get('textarea').setValue('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(panel.get('form[data-chat] p[role="status"]').text()).toBe(
      'Model connection failed'
    )
    await panel.get('textarea').setValue('again')
    expect(
      panel.get('form[data-chat] p[role="status"]').attributes('data-hushed')
    ).toBeUndefined()
  })

  it('hides a confirmation once typing starts, and keeps it hidden', async () => {
    home_view.value = 'chat'
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true
    })
    const panel = open_panel({ actor: null })
    await flush_promises()
    await panel.get('textarea').setValue('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    await panel.get('textarea').setValue('/copy')
    await panel.get('form').trigger('submit')
    await flush_promises()
    const status = () => panel.get('form[data-chat] p[role="status"]')
    expect(status().text()).toBe('Copied')
    expect(status().attributes('data-hushed')).toBeUndefined()
    await panel.get('textarea').setValue('n')
    expect(status().attributes('data-hushed')).toBeDefined()
    await panel.get('textarea').setValue('')
    expect(status().attributes('data-hushed')).toBeDefined()
  })

  it('a spent limit offers the credit packs in place of a pay link', async () => {
    home_view.value = 'chat'
    const panel = open_panel({ actor: null })
    await flush_promises()
    expect(panel.find('menu[data-buy-credit]').exists()).toBe(false)
    ask.mockRejectedValueOnce(
      new Error(
        "Today's free model use is spent. It resets at midnight UTC. Subscribe for more at https://realness.online/pay"
      )
    )
    await panel.get('textarea').setValue('Hi')
    await panel.get('form').trigger('submit')
    await flush_promises()
    const box = panel.get('aside#chat-panel > aside')
    expect(panel.get('form[data-chat] p[role="status"]').text()).toBe(
      "Today's free model use is spent. It resets at midnight UTC."
    )
    expect(
      box.findAll('menu[data-buy-credit] button').map(button => button.text())
    ).toEqual(['Buy $5', 'Buy $20', 'Buy $50'])
  })

  it('starts chat after the slide and the chevron swing, not after endless motion', async () => {
    let finish
    const swing = {
      finished: new Promise(resolve => (finish = resolve)),
      effect: { getComputedTiming: () => ({ endTime: 1310 }) }
    }
    const working = {
      finished: new Promise(() => {}),
      effect: { getComputedTiming: () => ({ endTime: Infinity }) }
    }
    const original = Element.prototype.getAnimations
    Element.prototype.getAnimations = function () {
      return this.id === 'chat-panel' ? [swing, working] : []
    }
    history.mockClear()
    home_view.value = 'chat'
    open_panel()
    await new Promise(resolve => setTimeout(resolve, 50))
    await flush_promises()
    expect(history).not.toHaveBeenCalled()
    finish()
    await flush_promises()
    expect(history).toHaveBeenCalledOnce()
    Element.prototype.getAnimations = original
  })

  it('says in the status box when another tab has the chat', async () => {
    home_view.value = 'chat'
    watch_owner.mockImplementationOnce(watcher => {
      watcher(true)
      return () => {}
    })
    const panel = open_panel({ actor: null })
    await flush_promises()
    const box = panel.get('aside#chat-panel > aside[aria-label="Status"]')
    expect(box.get('section[data-taken] p').text()).toBe('Open in another tab')
    expect(panel.get('textarea').attributes('disabled')).toBeUndefined()
    await box.get('section[data-taken] button').trigger('click')
    expect(take_back).toHaveBeenCalledOnce()
  })

  it('queues what is sent while a reply is still coming', async () => {
    home_view.value = 'chat'
    let finish = () => {}
    ask.mockClear()
    ask.mockImplementationOnce(
      () => new Promise(done => (finish = () => done({ text: 'One' })))
    )
    const panel = open_panel({ actor: null })
    await flush_promises()
    await panel.get('textarea').setValue('first')
    await panel.get('form').trigger('submit')
    await flush_promises()
    await panel.get('textarea').setValue('second')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(panel.get('textarea').element.value).toBe('')
    expect(panel.get('form[data-chat] p[role="status"]').text()).toBe(
      'Queued for after this turn'
    )
    expect(ask).toHaveBeenCalledOnce()
    finish()
    await flush_promises()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(ask.mock.calls[1][0].text).toContain('second')
    panel.unmount()
  })

  it('takes the chat back when this tab sends', async () => {
    home_view.value = 'chat'
    watch_owner.mockImplementationOnce(watcher => {
      watcher(true)
      return () => {}
    })
    take_back.mockClear()
    ask.mockClear()
    const panel = open_panel({ actor: null })
    await flush_promises()
    await panel.get('textarea').setValue('still here')
    await panel.get('form').trigger('submit')
    await flush_promises()
    expect(take_back).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('follows the visible viewport for a keyboard, not for browser chrome', async () => {
    const handlers = {}
    const visible = {
      offsetTop: 0,
      height: 700,
      addEventListener: (name, handler) => {
        handlers[name] = handler
      },
      removeEventListener: vi.fn()
    }
    vi.stubGlobal('visualViewport', visible)
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: 780
    })
    home_view.value = 'chat'
    const panel = mount(AsPanel, {
      attachTo: document.body,
      props: { actor: null },
      global: { stubs: { RouterLink: true } }
    })
    await flush_promises()
    const element = panel.get('#chat-panel').element
    expect(element.style.getPropertyValue('--visible-height')).toBe('')
    expect(element.style.getPropertyValue('--visible-top')).toBe('')

    visible.offsetTop = 80
    visible.height = 380
    handlers.resize()
    expect(element.style.getPropertyValue('--visible-height')).toBe('380px')
    expect(element.style.getPropertyValue('--visible-top')).toBe('80px')

    visible.offsetTop = 0
    visible.height = 740
    handlers.resize()
    expect(element.style.getPropertyValue('--visible-height')).toBe('')
    expect(element.style.getPropertyValue('--visible-top')).toBe('')
    delete document.documentElement.clientHeight
  })

  it('Escape asks to leave; Cmd+K clears the view', async () => {
    home_view.value = 'chat'
    const panel = open_panel()
    await flush_promises()
    await panel.find('aside').trigger('keydown', { key: 'Escape' })
    expect(panel.emitted('leave')).toHaveLength(1)
    await panel.find('aside').trigger('keydown', { key: 'k', metaKey: true })
    expect(panel.findAll('ol > li')).toHaveLength(0)
  })
})

describe('@/components/chat/as-panel vault link', () => {
  it('leaves the vault link out of the header, where the menu already has it', async () => {
    home_view.value = 'chat'
    const panel = mount(AsPanel, {
      props: { actor: null },
      global: {
        stubs: {
          RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }
        }
      }
    })
    await flush_promises()
    expect(panel.find('header a[href="/vault"]').exists()).toBe(false)
    expect(panel.find('header').text()).toBe('Chat')
  })
})
