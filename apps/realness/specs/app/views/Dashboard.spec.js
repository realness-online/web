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

vi.mock('@/utils/diagrams', () => ({
  draw_diagrams: vi.fn(async () => []),
  mark_diagrams: vi.fn()
}))

import Dashboard from '@/views/Dashboard.vue'
import { note_html } from '#root/src/sync/vault-items.js'

enable_auto_unmount(after_each)

const PAGE = `<!doctype html><html itemtype="https://schema.org/WebPage"><body><main>
  <h1 itemprop="headline">Dashboard</h1>
  <section itemprop="articleBody">
    <article itemscope itemtype="https://schema.org/Plan" itemid="/+1/plans/1">
      <header><h2 itemprop="name"><a href="/vault/+1/plans/1">Blog</a></h2></header>
      <p itemprop="nextItem"><strong>b2</strong> Publish the draft</p>
      <ul><li itemprop="citation"><a href="/vault/+1/sources/1" itemprop="name">Hugo</a></li></ul>
    </article>
  </section>
</main></body></html>`

after_each(() => vi.unstubAllGlobals())

const at_page = () =>
  mount(Dashboard, { global: { stubs: { 'router-link': true } } })

describe('@/views/Dashboard', () => {
  it('shows each open plan with its next step and matching notes', async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        note_html({ path: 'Areas/Realness/pages/dashboard.html', text: PAGE })
    }))
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith(
      '/v1/vault/note?path=Areas%2FRealness%2Fpages%2Fdashboard.html',
      { headers: { authorization: 'Bearer token' } }
    )
    const plan = page.get('article[itemtype$="/Plan"]')
    expect(plan.get('h2').text()).toBe('Blog')
    expect(plan.get('[itemprop="nextItem"]').text()).toContain(
      'Publish the draft'
    )
    expect(plan.get('[itemprop="citation"] a').attributes('href')).toBe(
      '/vault/+1/sources/1'
    )
  })

  it('says when the dashboard will not load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
    )
    const page = at_page()
    await flush_promises()
    expect(page.text()).toContain('Your dashboard could not load.')
  })
})
