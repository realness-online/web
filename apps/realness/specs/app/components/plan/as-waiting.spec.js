import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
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
  beforeEach(() => {
    localStorage.me = '/+1628'
    pages = { 'Waiting.html': item_html('change', change) }
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === '/v1/quarantine/approve') {
        pages['Waiting.html'] = ''
        return new Response('{}', { status: 200 })
      }
      if (url.endsWith('Waiting.html'))
        return new Response(pages['Waiting.html'], { status: 200 })
      if (url.endsWith('run.sh'))
        return new Response('echo hi', { status: 200 })
      return new Response('', { status: 404, ...init })
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('lists each waiting file with its count, signed in as the person', async () => {
    const wrapper = mount(Waiting)
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('Waiting · 1')
    expect(wrapper.find('summary code').text()).toBe('vault/Projects/a/run.sh')
    expect(fetch.mock.calls[0][0]).toBe(
      '/v1/people/+1628/quarantine/Waiting.html'
    )
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Bearer tok')
  })

  it('opening a file shows what it holds', async () => {
    const wrapper = mount(Waiting)
    await flushPromises()
    const details = wrapper.find('details')
    details.element.open = true
    await details.trigger('toggle')
    await flushPromises()
    expect(wrapper.find('pre').text()).toBe('echo hi')
  })

  it('Approve sends the verdict, and the file leaves the list', async () => {
    const wrapper = mount(Waiting)
    await flushPromises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flushPromises()
    const sent = fetch.mock.calls.find(
      ([url]) => url === '/v1/quarantine/approve'
    )
    expect(JSON.parse(sent[1].body)).toEqual({
      path: change.path,
      at: change.at
    })
    expect(wrapper.find('section').exists()).toBe(false)
  })

  it('tells the page the new count after a verdict', async () => {
    const counts = []
    const listen = event => counts.push(event.detail)
    globalThis.addEventListener('realness-waiting-count', listen)
    const wrapper = mount(Waiting)
    await flushPromises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flushPromises()
    expect(counts).toEqual([1, 0])
    globalThis.removeEventListener('realness-waiting-count', listen)
  })

  it('shows nothing when no file waits', async () => {
    pages['Waiting.html'] = ''
    const wrapper = mount(Waiting)
    await flushPromises()
    expect(wrapper.find('section').exists()).toBe(false)
  })
})
