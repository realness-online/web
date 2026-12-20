import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { flushPromises as flush_promises, mount } from '@vue/test-utils'

const changes = [
  {
    actor: 'a-1',
    path: 'AGENTS.md',
    at: '2026-12-19T18:04:00Z',
    base: 'v1',
    held: 'people/+1/quarantine/one.html',
    reasons: 'the file changed since the actor started'
  }
]

vi.mock('@/utils/settled-user', () => ({
  settled_token: async () => 'token'
}))

vi.mock('@/utils/waiting', async import_original => {
  const actual = await import_original()
  return {
    ...actual,
    load_waiting: vi.fn(async () => changes),
    load_conflicts: vi.fn(async () => [])
  }
})

import Waiting from '@/components/plan/as-waiting.vue'

after_each(() => vi.unstubAllGlobals())

describe('@/components/plan/as-waiting', () => {
  it('asks about actor work through the shared card and sends the answer', async () => {
    localStorage.me = '/+1'
    const fetch = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', fetch)
    const page = mount(Waiting)
    await flush_promises()
    const card = page.get('article[aria-label="Actor work to bring in"]')
    expect(card.get('header h2').text()).toBe('Actor work to bring in')
    expect(card.text()).toContain('Admit 1 file')
    expect(card.text()).toContain("Keep your vault's copy")
    expect(card.text()).toContain('AGENTS.md')
    await card
      .findAll('menu[aria-label="Admit this actor\'s work?"] button')
      .find(button => button.text().includes('Admit 1 file'))
      .trigger('click')
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith(
      '/v1/quarantine/approve',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          path: 'AGENTS.md',
          at: '2026-12-19T18:04:00Z'
        })
      })
    )
    expect(card.text()).toContain('Admitted')
  })
})
