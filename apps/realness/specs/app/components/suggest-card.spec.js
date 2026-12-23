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

vi.mock('@/utils/settled-user', () => ({
  settled_token: async () => 'token'
}))

import SuggestCard from '@/components/suggest-card.vue'
import { item_html } from '#root/lib/items.js'

enable_auto_unmount(after_each)
after_each(() => vi.unstubAllGlobals())

const PAIRS = item_html('suggestion', {
  a: '/+1/projects/1',
  b: '/+1/projects/2',
  a_title: 'Realness',
  b_title: 'Published site',
  sessions: '23',
  notes: 'Deploy notes'
})

const serve = () => {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push({ url, init })
      return { ok: true, status: 200, text: async () => PAIRS }
    })
  )
  return calls
}

describe('@/components/suggest-card', () => {
  it('k7: shows each pair with its reason', async () => {
    serve()
    const page = mount(SuggestCard)
    await flush_promises()
    expect(page.find('h3').text()).toBe('Realness and Published site')
    expect(page.find('[itemprop="description"]').text()).toBe(
      '23 sessions together; both name Deploy notes'
    )
  })

  it('k7: Link posts the pair to sync', async () => {
    const calls = serve()
    const page = mount(SuggestCard)
    await flush_promises()
    await page
      .findAll('button')
      .find(button => button.text().startsWith('Link'))
      .trigger('click')
    await flush_promises()
    const sent = calls.find(call => call.init.method === 'POST')
    expect(sent.url).toBe('/v1/vault/suggestions/link')
    expect(JSON.parse(sent.init.body)).toEqual({
      a: '/+1/projects/1',
      b: '/+1/projects/2'
    })
  })
})
