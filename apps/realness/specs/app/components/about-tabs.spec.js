import { plans_html } from '#root/src/sync/vault-items.js'
import {
  afterEach as after_each,
  describe,
  it,
  expect,
  vi
} from 'vite-plus/test'
import { flushPromises as flush_promises, mount } from '@vue/test-utils'

vi.mock('@/utils/diagrams', () => ({
  draw_diagrams: vi.fn(async () => []),
  hide_until_drawn: vi.fn(),
  reveal_when_drawn: vi.fn()
}))

import AboutTabs from '@/components/about-tabs.vue'
import VaultAbout from '@/views/VaultAbout.vue'

after_each(() => vi.unstubAllGlobals())

const SHARED = [
  {
    itemid: '/+1628/projects/1',
    path: 'Projects/hosting.md',
    title: 'Hosting',
    area: 'Realness',
    created: '2026-11-02T10:00:00.000Z',
    diagram: null,
    nodes: { open: 2, done: 1, active: [], blocked: [] }
  },
  {
    itemid: '/+1628/projects/2',
    path: 'Projects/leads.md',
    title: 'Leads',
    area: 'SEEQ',
    created: '2026-11-01T10:00:00.000Z',
    diagram: null,
    nodes: { open: 1, done: 0, active: [], blocked: [] }
  }
]

const stubs = {
  'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }
}

describe('@/components/about-tabs', () => {
  it('d1: offers Thoughts and Vault, and marks the one open', () => {
    const wrapper = mount(AboutTabs, {
      props: { tab: 'vault' },
      global: { stubs }
    })
    const links = wrapper.findAll('nav[aria-label="Experiences"] a')
    expect(links.map(link => [link.text(), link.attributes('href')])).toEqual([
      ['Thoughts', '/about'],
      ['Vault', '/vault/about']
    ])
    expect(links[1].attributes('aria-current')).toBe('page')
    expect(links[0].attributes('aria-current')).toBeUndefined()
  })
})

describe('@/views/VaultAbout', () => {
  it('u1: shows the plans people share, and every link stays in the vault', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => plans_html(SHARED)
      }))
    )
    const wrapper = mount(VaultAbout, { global: { stubs } })
    await flush_promises()
    expect(wrapper.get('h1').text()).toBe('Vault')
    const hrefs = wrapper
      .findAll('nav[aria-label="Vault"] a')
      .map(link => link.attributes('href'))
    expect(hrefs).toEqual(['/vault', '/vault/docs'])
    expect(wrapper.text()).toContain('Projects people share')
    expect(wrapper.text()).toContain('Hosting')
  })

  it('u1: leaves the shared plans out when nobody shares one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => plans_html([])
      }))
    )
    const wrapper = mount(VaultAbout, { global: { stubs } })
    await flush_promises()
    expect(wrapper.text()).not.toContain('Projects people share')
    expect(wrapper.text()).toContain('Organizations')
  })
})
