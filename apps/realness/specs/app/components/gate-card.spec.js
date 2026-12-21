import {
  afterEach as after_each,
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

vi.mock('@/utils/serverless', async () => {
  const { ref } = await import('vue')
  return { current_user: ref({ getIdToken: async () => 'token' }) }
})

vi.mock('@/utils/settled-user', () => ({
  settled_token: async () => 'token'
}))

import GateCard from '@/components/gate-card.vue'
import { chat_discuss } from '@/utils/chat-discuss'
import { use_home_view } from '@/use/home-view'
import { gates_html } from '#root/src/dashboard/gates.js'

enable_auto_unmount(after_each)

const GATES = gates_html([
  {
    plan: 'Graph Memory',
    itemid: '/+1/projects/1',
    description: 'One merged plan.',
    id: 'G2',
    goal: 'Scott decides',
    done_when: 'Scott comes back and tries the page',
    file: 'Projects/graph-memory/index.md',
    track: 'Coming back',
    before: ['d4', 'd5'],
    after: ['d6 review decisions']
  }
])

after_each(() => {
  chat_discuss.value = ''
  vi.unstubAllGlobals()
})

describe('@/components/gate-card', () => {
  it('Discuss opens chat with the gate queued as its draft', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, text: async () => GATES }))
    )
    const page = mount(GateCard)
    await flush_promises()
    await page
      .findAll('footer button')
      .find(button => button.text() === 'Discuss')
      .trigger('click')
    expect(chat_discuss.value).toBe(
      `About "Graph Memory · G2" (${location.origin}/vault/+1/projects/1): `
    )
    expect(use_home_view().shows.value.chat).toBe(true)
    expect(page.find('section.gate').attributes('itemid')).toBe(
      '/+1/projects/1#G2'
    )
  })
})
