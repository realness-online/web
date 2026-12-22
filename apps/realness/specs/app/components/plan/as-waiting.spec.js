import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vitest'
import { flushPromises as flush_promises, mount } from '@vue/test-utils'
import { item_html } from '#root/lib/items.js'
import Waiting from '@/components/plan/as-waiting.vue'

vi.mock('@/utils/settled-user', () => ({ settled_token: async () => 'tok' }))

const change = {
  path: 'vault/Projects/a/run.sh',
  action: 'write',
  actor: 'chat',
  base: 'new',
  held: 'people/+1628/quarantine/chat/vault/Projects/a/run.sh',
  held_version: '',
  at: '2026-12-08T10:00:00.000Z'
}

describe('a5: the Waiting list on the Vault page', () => {
  let pages
  before_each(() => {
    localStorage.me = '/+1628'
    pages = {
      'Waiting.html': item_html('change', change),
      'vault/Waiting.html': item_html('waiting', {
        path: change.path,
        at: change.at,
        reasons: 'it carries a script'
      })
    }
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === '/v1/quarantine/approve') {
        pages['Waiting.html'] = ''
        return new Response('{}', { status: 200 })
      }
      if (url.endsWith('/vault/Waiting.html'))
        return new Response(pages['vault/Waiting.html'], { status: 200 })
      if (url.endsWith('/quarantine/Waiting.html'))
        return new Response(pages['Waiting.html'], { status: 200 })
      if (url.endsWith('run.sh'))
        return new Response('echo hi', { status: 200 })
      return new Response('', { status: 404, ...init })
    })
  })
  after_each(() => vi.restoreAllMocks())

  it('groups waiting files by actor and plan, signed in as the person', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.find('h3').text()).toBe('a')
    expect(wrapper.find('header p').text()).toContain('changed 1 file,')
    expect(wrapper.find('menu button strong').text()).toBe('Admit 1 file')
    expect(wrapper.find('details details summary code').text()).toBe(
      'vault/Projects/a/run.sh'
    )
    expect(fetch.mock.calls[0][0]).toBe(
      '/v1/people/+1628/quarantine/Waiting.html'
    )
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Bearer tok')
  })

  it('says in plain words why a file waits', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.text()).toContain('1 wait: the page has a script')
  })

  it('opening a file shows what it holds', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    const details = wrapper.find('details details')
    details.element.open = true
    await details.trigger('toggle')
    await flush_promises()
    expect(wrapper.find('pre').text()).toBe('echo hi')
  })

  it('Approve sends the verdict, and the file leaves the list', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flush_promises()
    const sent = fetch.mock.calls.find(
      ([url]) => url === '/v1/quarantine/approve'
    )
    expect(JSON.parse(sent[1].body)).toEqual({
      path: change.path,
      at: change.at
    })
    expect(wrapper.find('menu button').exists()).toBe(false)
    expect(wrapper.text()).toContain('Admitted')
  })

  it('tells the page the new count after a verdict', async () => {
    const counts = []
    const listen = event => counts.push(event.detail)
    globalThis.addEventListener('realness-waiting-count', listen)
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flush_promises()
    expect(counts.at(-1)).toBe(0)
    globalThis.removeEventListener('realness-waiting-count', listen)
  })

  it('shows nothing when no file waits', async () => {
    pages['Waiting.html'] = ''
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.find('article').exists()).toBe(false)
  })
})
