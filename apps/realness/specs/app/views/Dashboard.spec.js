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
import { item_html } from '#root/lib/items.js'
import { chat_discuss } from '@/utils/chat-discuss'
import { use_home_view } from '@/use/home-view'

enable_auto_unmount(after_each)

const PAGE = `<!doctype html><html itemtype="https://schema.org/WebPage"><body><main>
  <h1 itemprop="headline">Dashboard</h1>
  <section itemprop="articleBody">
    <article itemscope itemtype="https://schema.org/Plan" itemid="/+1/projects/1">
      <header><h2 itemprop="name"><a href="/vault/+1/projects/1">Blog</a></h2></header>
      <p itemprop="nextItem"><strong>b2</strong> Publish the draft</p>
      <ul><li itemprop="citation"><a href="/vault/+1/sources/1" itemprop="name">Hugo</a></li></ul>
      <footer><button type="button" data-action="discuss">Discuss</button> <button type="button" data-action="recall">Where was I?</button></footer>
    </article>
  </section>
</main></body></html>`

after_each(() => vi.unstubAllGlobals())

const at_page = () =>
  mount(Dashboard, {
    global: {
      stubs: {
        'router-link': true,
        Transition: { template: '<slot />' }
      }
    }
  })

describe('@/views/Dashboard', () => {
  it('shows each open plan with its next step and matching notes', async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => PAGE
    }))
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith(
      '/v1/dashboard',
      expect.objectContaining({ cache: 'no-store' })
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

  it('Discuss on a card opens chat with its title and link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, text: async () => PAGE }))
    )
    const page = at_page()
    await flush_promises()
    await page.get('[data-action="discuss"]').trigger('click')
    expect(chat_discuss.value).toBe(
      `About "Blog" (${location.origin}/vault/+1/projects/1): `
    )
    expect(use_home_view().shows.value.chat).toBe(true)
  })

  it('Where was I? asks chat to search past sessions for the plan', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, text: async () => PAGE }))
    )
    const page = at_page()
    await flush_promises()
    await page.get('[data-action="recall"]').trigger('click')
    expect(chat_discuss.value).toBe(
      `Where did we leave "Blog" (${location.origin}/vault/+1/projects/1)? Use remember with action where and path set to that plan, then say where it ended and the next step.`
    )
  })

  it('files a clipping inside the waiting card and shows the next', async () => {
    const waiting_page = PAGE.replace(
      '<article itemscope itemtype="https://schema.org/Plan"',
      `<article itemscope itemtype="https://schema.org/ItemList" data-kind="waiting">
        <header><h2>Waiting for you</h2><small>2 clippings need a folder</small></header>
        <ul><li><a href="/vault/+1/sources/1">Clip A</a></li></ul>
        <p><a href="/vault?dashboard&clippings=1" data-action="file-clippings">File clippings</a></p>
      </article>
      <article itemscope itemtype="https://schema.org/Plan"`
    )
    const list = `<section id="clippings-work">
      <p data-count="2">2 clippings need a folder</p>
      <ul data-folders><li>Resources/AI/News<small data-sample>Ollama</small></li><li>Resources/Art<small data-sample>Posters</small></li></ul>
      <article itemscope itemtype="/Clipping" itemid="/+1/sources/1">
        <dl>
          <dt>title</dt><dd><span itemprop="name">Clip A</span></dd>
          <dt>source</dt><dd><span itemprop="url">https://example.com/a</span></dd>
          <dt>description</dt><dd><span itemprop="description">First clip</span></dd>
          <dt>file</dt><dd><span itemprop="file">Clippings/A.md</span></dd>
          <dt>folder</dt><dd><span itemprop="folder">Resources/AI/News</span></dd>
          <dt>confidence</dt><dd><span itemprop="confidence">0.72</span></dd>
          <dt>kind</dt><dd><span itemprop="kind">article</span></dd>
        </dl>
      </article>
      <article itemscope itemtype="/Clipping" itemid="/+1/sources/2">
        <dl>
          <dt>title</dt><dd><span itemprop="name">Clip B</span></dd>
          <dt>source</dt><dd><span itemprop="url">https://example.com/b</span></dd>
          <dt>description</dt><dd><span itemprop="description">Second clip</span></dd>
          <dt>file</dt><dd><span itemprop="file">Clippings/B.md</span></dd>
          <dt>folder</dt><dd><span itemprop="folder">Resources/Art</span></dd>
          <dt>confidence</dt><dd><span itemprop="confidence">0.6</span></dd>
          <dt>kind</dt><dd><span itemprop="kind">article</span></dd>
        </dl>
      </article>
    </section>`
    const fetch = vi.fn(async (url, options = {}) => {
      if (url === '/v1/vault/clippings') {
        return { ok: true, status: 200, text: async () => list }
      }
      if (url === '/v1/vault/clippings/file') {
        return { ok: true, status: 204, text: async () => '' }
      }
      return { ok: true, status: 200, text: async () => waiting_page }
    })
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    const card = () => page.get('article[aria-label="Waiting for you"]')
    expect(page.findAll('article[data-kind="waiting"]')).toHaveLength(1)
    expect(card().get('header small').text()).toBe('2 clippings need a folder')
    expect(card().text()).toContain('Clip A')
    expect(card().text()).toContain('example.com')
    const guess = card().get('button[data-guess]')
    expect(guess.text()).toContain('AI/News')
    expect(guess.text()).toContain("Jev's pick 72%")
    expect(guess.text()).not.toContain('with Ollama')
    expect(card().find('select').exists()).toBe(false)
    await card().get('nav[aria-label="Another folder"] button').trigger('click')
    const area = card()
      .findAll('nav[aria-label="Areas"] button')
      .find(button => button.text() === 'Art')
    await area.trigger('click')
    expect(card().get('menu[aria-label="Folders in area"]').text()).toContain(
      'with Posters'
    )
    await guess.trigger('click')
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith(
      '/v1/vault/clippings/file',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          path: 'Clippings/A.md',
          folder: 'Resources/AI/News',
          kind: 'article'
        })
      })
    )
    expect(card().get('header small').text()).toBe('1 clipping needs a folder')
    expect(card().text()).toContain('Filed in AI/News')
    expect(card().text()).toContain('Clip B')
    expect(card().find('button[data-guess]').text()).toContain('Art')
    expect(card().text()).toContain('AI/News')
  })

  it('shows sync conflicts as one card in the dashboard grid', async () => {
    const conflict = item_html('sync-conflict', {
      file: 'vault/Waiting.html',
      copy: 'vault/Waiting.conflict.html',
      found: '2026-12-19T18:53:00.000Z',
      mine_size: '20',
      theirs_size: '20',
      mine_only: '0',
      theirs_only: '0'
    })
    const fetch = vi.fn(async url => {
      if (url === '/v1/conflicts')
        return { ok: true, status: 200, text: async () => conflict }
      return { ok: true, status: 200, text: async () => PAGE }
    })
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    const cards = page.findAll('article[aria-label="Sync conflicts"]')
    expect(cards).toHaveLength(1)
    expect(cards[0].text()).toContain('Both copies hold the same lines.')
    expect(cards[0].text()).toContain('Remove the duplicate')
  })

  it('loads the dashboard from sync on production', async () => {
    const fetch = vi.fn(async url => {
      if (url === '/v1/dashboard')
        return { ok: true, status: 200, text: async () => PAGE }
      return { ok: true, status: 200, text: async () => '' }
    })
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    expect(page.get('article[itemtype$="/Plan"] h2').text()).toBe('Blog')
  })

  it('refreshes when a vault change bumps reload', async () => {
    let text = PAGE
    const fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => text
    }))
    vi.stubGlobal('fetch', fetch)
    const page = at_page()
    await flush_promises()
    const dashboard_calls = () =>
      fetch.mock.calls.filter(([url]) => url === '/v1/dashboard').length
    expect(dashboard_calls()).toBe(1)
    text = PAGE.replace('Blog', 'Blog 2')
    await page.setProps({ reload: 1 })
    await flush_promises()
    expect(dashboard_calls()).toBe(2)
    expect(page.get('article[itemtype$="/Plan"] h2').text()).toBe('Blog 2')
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
