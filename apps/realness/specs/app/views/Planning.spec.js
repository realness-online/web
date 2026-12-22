import { plans_html } from '#root/src/sync/vault-items.js'
import { readFileSync as read_file_sync } from 'node:fs'
import { join } from 'node:path'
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
  return { current_user: ref(null) }
})

vi.mock('@/utils/diagrams', () => ({
  draw_diagrams: vi.fn(async () => []),
  hide_until_drawn: vi.fn(),
  reveal_diagrams: vi.fn(),
  reveal_when_drawn: vi.fn()
}))

import Planning from '@/views/Planning.vue'
import { current_user } from '@/utils/serverless'
import { plan_view } from '@/utils/preference'
import {
  draw_diagrams,
  hide_until_drawn,
  reveal_diagrams,
  reveal_when_drawn
} from '@/utils/diagrams'

enable_auto_unmount(after_each)

const PLANS = [
  {
    itemid: '/+1555/projects/1',
    path: 'Projects/realness-hosting.md',
    title: 'Hosting',
    area: 'Realness',
    diagram: 'flowchart LR',
    nodes: { open: 2, done: 1, active: [], blocked: ['hs10'] }
  },
  {
    itemid: '/+1555/projects/2',
    path: 'Projects/seeq-leads/index.md',
    title: 'SEEQ leads',
    area: 'SEEQ',
    diagram: null,
    nodes: { open: 5, done: 0, active: [], blocked: [] }
  }
]

/** f1: two plans in the person's vault, two an org shares. */
const PLACED = [
  { ...PLANS[0], source: 'mine', topic: 'hosting' },
  { ...PLANS[1], source: 'org' },
  {
    itemid: '/+1555/projects/3',
    path: 'Projects/realness-halo.md',
    title: 'Halo',
    area: 'Realness',
    source: 'mine',
    topic: 'hosting',
    diagram: null,
    nodes: { open: 1, done: 0, active: [], blocked: [] }
  },
  {
    itemid: '/+1555/projects/4',
    path: 'orgs/+seeq/Projects/models.md',
    title: 'SEEQ models',
    area: 'SEEQ',
    source: 'org',
    diagram: null,
    nodes: { open: 1, done: 0, active: [], blocked: [] }
  }
]

const COUNTS = [
  {
    itemid: '/+1555/projects/none',
    title: 'Empty plan',
    area: 'Realness',
    diagram: null,
    nodes: { open: 0, done: 0, active: [], blocked: [] }
  },
  {
    itemid: '/+1555/projects/done',
    title: 'Finished plan',
    area: 'Realness',
    diagram: null,
    nodes: { open: 0, done: 4, active: [], blocked: [] }
  },
  {
    itemid: '/+1555/projects/close',
    title: 'Nearly there',
    area: 'Realness',
    diagram: null,
    nodes: { open: 1, done: 3, active: [], blocked: [] }
  },
  {
    itemid: '/+1555/projects/many',
    title: 'Big plan',
    area: 'SEEQ',
    source: 'org',
    diagram: null,
    nodes: { open: 8, done: 4, active: ['b1'], blocked: [] }
  },
  {
    itemid: '/+1555/projects/mid',
    title: 'Halfway',
    area: 'SEEQ',
    source: 'org',
    ongoing: true,
    diagram: null,
    nodes: { open: 5, done: 3, active: [], blocked: [] }
  },
  {
    itemid: '/+1555/projects/stuck',
    title: 'Stuck plan',
    area: 'SEEQ',
    source: 'org',
    diagram: null,
    nodes: { open: 3, done: 1, active: [], blocked: ['hs10'] }
  }
]

const respond = (plans = PLANS) => {
  const spy = vi.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => plans_html(plans)
  }))
  vi.stubGlobal('fetch', spy)
  return spy
}

const LISTED = [
  {
    path: 'Projects/realness-hosting.md',
    title: 'realness hosting',
    area: 'Realness',
    updated: '2026-11-18T01:00:00.000Z'
  },
  {
    path: 'Projects/gone.md',
    title: 'gone',
    area: 'Gone',
    updated: '2026-11-17T01:00:00.000Z'
  }
]

/**
 * Answer each fetch by its path; any other path is a 404.
 * @param {Record<string, string>} pages
 */
const answer_by_path = pages => {
  const spy = vi.fn(async url => {
    const page = pages[url.replace(/^\//, '')]
    return page === undefined
      ? { ok: false, status: 404, text: async () => '' }
      : { ok: true, status: 200, text: async () => page }
  })
  vi.stubGlobal('fetch', spy)
  return spy
}

/** Stub the viewport watch; the answer marks the nth watched cover as seen. */
const observe = () => {
  const watched = []
  let callback = () => {}
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(on_seen) {
        callback = on_seen
      }
      observe(element) {
        watched.push(element)
      }
      unobserve() {}
      disconnect() {}
    }
  )
  return index => callback([{ isIntersecting: true, target: watched[index] }])
}

const at = (search, chosen = 'work') => {
  plan_view.value = chosen
  vi.stubGlobal('location', { search, pathname: '/vault' })
}

after_each(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

const router_link_stub = {
  props: ['to'],
  template: '<a :href="to"><slot /></a>'
}

const at_page = () =>
  mount(Planning, { global: { stubs: { 'router-link': router_link_stub } } })

describe('@/views/Planning', () => {
  it('shows the working border while the plans load, and clears it after', async () => {
    at('')
    respond()
    const calls = []
    mount(Planning, {
      global: {
        stubs: { 'router-link': router_link_stub },
        provide: { set_working: active => calls.push(active) }
      }
    })
    await flush_promises()
    expect(calls).toEqual([true, false])
  })

  it('keeps the page and its working signs visible until the plans arrive', async () => {
    at('')
    let answer = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(resolve => (answer = resolve)))
    )
    const calls = []
    const wrapper = mount(Planning, {
      global: {
        stubs: { 'router-link': router_link_stub },
        provide: { set_working: active => calls.push(active) }
      }
    })
    await flush_promises()
    expect(calls).toEqual([true])
    expect(wrapper.find('[aria-label="Loading"]').exists()).toBe(true)
    answer({ ok: true, status: 200, text: async () => plans_html(PLANS) })
    await flush_promises()
    expect(wrapper.find('[aria-label="Loading"]').exists()).toBe(false)
    expect(hide_until_drawn).toHaveBeenCalled()
    expect(reveal_when_drawn).toHaveBeenCalled()
  })

  it('draws each plan as the old cover: a figure holding its diagram, then its title', async () => {
    at('')
    const fetch = respond()
    const page = at_page()
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith('/v1/vault/projects', { headers: {} })
    const covers = page.findAll('section > article')
    expect(covers.length).toBe(2)
    expect(
      covers.map(cover => cover.get('[itemprop="headline"]').text())
    ).toEqual(['Hosting', 'SEEQ leads'])
    expect(covers[0].get('figure > pre.mermaid').text()).toBe('flowchart LR')
    expect(covers[0].get('[itemprop="headline"]').element.tagName).toBe('H3')
    expect(covers[0].get('[itemprop="url"]').attributes('href')).toBe(
      '/vault/+1555/projects/1'
    )
    expect(covers[0].find('[itemprop="genre"]').exists()).toBe(false)
    expect(covers[0].attributes('data-area')).toBe('Realness')
    expect(covers[0].text()).toContain('2')
    expect(covers[0].text()).toContain('hs10')
    expect(covers[1].find('pre.mermaid').exists()).toBe(false)
  })

  it('keeps nested plans on their root project card', async () => {
    at('')
    respond([
      PLANS[0],
      {
        ...PLANS[1],
        path: 'people/+1555/vault/Projects/seeq-leads/index.md'
      },
      {
        itemid: '/+1555/projects/10',
        path: 'people/+1555/vault/Projects/seeq-leads/poster-1/index.md',
        title: 'Poster one',
        area: 'SEEQ',
        diagram: null,
        nodes: { open: 0, done: 1, active: [], blocked: [] }
      }
    ])
    const page = at_page()
    await flush_promises()
    const covers = page.findAll('section > article')
    expect(covers.length).toBe(2)
    const nested = page
      .get('nav[aria-label="Nested plans"]')
      .findAll('a')
      .map(link => [link.text(), link.attributes('href')])
    expect(nested).toEqual([['Poster one', '/vault/+1555/projects/10']])
  })

  it('tiles the covers on the thoughts grid', () => {
    const view = read_file_sync(
      join(import.meta.dirname, '../../../src/app/views/Planning.vue'),
      'utf8'
    )
    const style = view.slice(view.indexOf('<style lang="stylus">'))
    expect(style).toMatch(/> section \{[^}]*standard-grid/)
    expect(style).toMatch(/> article \{[^}]*display: grid/)
    expect(style).toMatch(/&\[hidden\] \{\s*display: none/)
    expect(style).toMatch(/&\[aria-pressed='true'\]/)
  })

  it('shows listed titles at once, and fills a plan from its note when its cover is seen', async () => {
    at('')
    const seen = observe()
    const fetch = answer_by_path({
      'v1/vault/projects': plans_html(LISTED),
      'v1/vault/plan?path=Projects%2Frealness-hosting.md': plans_html([
        PLANS[0]
      ])
    })
    const page = at_page()
    await flush_promises()
    const titles = () =>
      page
        .findAll('section > article')
        .map(cover => cover.get('[itemprop="headline"]').text())
    expect(titles()).toEqual(['realness hosting', 'gone'])
    expect(page.find('[itemprop="url"]').exists()).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
    seen(0)
    await flush_promises()
    expect(titles()).toEqual(['Hosting', 'gone'])
    const [container] = draw_diagrams.mock.calls[0]
    expect(container.querySelector('pre.mermaid')?.textContent).toBe(
      'flowchart LR'
    )
    seen(0)
    await flush_promises()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('draws the diagram of a plan that arrives whole, as an org plan does', async () => {
    at('')
    const seen = observe()
    const fetch = respond()
    at_page()
    await flush_promises()
    seen(0)
    await flush_promises()
    const [container] = draw_diagrams.mock.calls[0]
    expect(container.querySelector('pre.mermaid')?.textContent).toBe(
      'flowchart LR'
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('drops a listed path whose note is no plan', async () => {
    at('')
    const seen = observe()
    answer_by_path({ 'v1/vault/projects': plans_html(LISTED) })
    const page = at_page()
    await flush_promises()
    seen(1)
    await flush_promises()
    expect(page.findAll('section > article').length).toBe(1)
  })

  it('a state filter fills every listed plan, and hides the unread ones meanwhile', async () => {
    at('?state=blocked')
    observe()
    const fetch = answer_by_path({
      'v1/vault/projects': plans_html(LISTED),
      'v1/vault/plan?path=Projects%2Frealness-hosting.md': plans_html([
        PLANS[0]
      ])
    })
    const page = at_page()
    await flush_promises()
    expect(fetch).toHaveBeenCalledTimes(3)
    const covers = page.findAll('section > article')
    expect(covers.length).toBe(1)
    expect(covers[0].attributes('hidden')).toBeUndefined()
    expect(covers[0].get('[itemprop="headline"]').text()).toBe('Hosting')
  })

  it('f1: filters in place by where plans live and their topic, and keeps the address in step', async () => {
    at('')
    const replace = vi.spyOn(history, 'replaceState')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const pills = page.get('nav[aria-label="Plans by area"]').findAll('button')
    expect(pills.map(pill => pill.text())).toEqual([
      'All',
      'My vault',
      'SEEQ',
      'hosting'
    ])
    expect(pills[0].attributes('aria-pressed')).toBe('true')
    await pills[2].trigger('click')
    const covers = page.findAll('section > article')
    expect(
      covers
        .map(cover => cover.find('[itemprop="genre"]'))
        .filter(genre => genre.exists())
        .map(genre => genre.text())
    ).toEqual(['hosting', 'hosting'])
    expect(covers[0].attributes('hidden')).toBeDefined()
    expect(covers[1].attributes('hidden')).toBeUndefined()
    expect(pills[2].attributes('aria-pressed')).toBe('true')
    expect(replace).toHaveBeenCalledWith(null, '', '/vault?area=SEEQ')
  })

  it('waits for a restored sign-in, then asks with its token', async () => {
    at('')
    const fetch = respond()
    current_user.value = undefined
    at_page()
    await flush_promises()
    current_user.value = { getIdToken: async () => 'token' }
    await flush_promises()
    expect(fetch).toHaveBeenCalledWith('/v1/vault/projects', {
      headers: { authorization: 'Bearer token' }
    })
    current_user.value = null
  })

  it('narrows to plans by how far along they are', async () => {
    at('')
    respond(COUNTS)
    const page = at_page()
    await flush_promises()
    const show = page.get('fieldset[aria-label="View"] select')
    expect(show.findAll('option').map(option => option.text())).toEqual([
      'All',
      'Unplanned',
      'Close to done',
      'Working',
      'Blocked',
      'Cooling off',
      'Many nodes',
      'Ongoing',
      'Scouts',
      'On actors'
    ])
    const titles = () =>
      page
        .findAll('section > article')
        .filter(cover => cover.attributes('hidden') === undefined)
        .map(cover => cover.get('[itemprop="headline"]').text())

    await show.setValue('none')
    expect(titles()).toEqual(['Empty plan'])
    await show.setValue('close')
    expect(titles()).toEqual(['Nearly there'])
    await show.setValue('working')
    expect(titles()).toEqual(['Big plan'])
    await show.setValue('blocked')
    expect(titles()).toEqual(['Stuck plan'])
    await show.setValue('many')
    expect(titles()).toEqual(['Big plan'])
    await show.setValue('ongoing')
    expect(titles()).toEqual(['Halfway'])
    await show.setValue('')
    expect(titles().length).toBe(6)
  })

  it('shows plans with work left and no edit for two weeks as cooling off', async () => {
    vi.useFakeTimers({
      now: new Date('2026-12-03T12:00:00Z'),
      toFake: ['Date']
    })
    at('')
    respond([
      { ...COUNTS[2], updated: '2026-11-01T00:00:00.000Z' },
      { ...COUNTS[4], updated: '2026-12-01T00:00:00.000Z' },
      { ...COUNTS[1], updated: '2026-10-01T00:00:00.000Z' }
    ])
    const page = at_page()
    await flush_promises()
    await page.get('fieldset[aria-label="View"] select').setValue('cooling')
    const shown = page
      .findAll('section > article')
      .filter(cover => cover.attributes('hidden') === undefined)
      .map(cover => cover.get('[itemprop="headline"]').text())
    vi.useRealTimers()
    expect(shown).toEqual(['Nearly there'])
  })

  it('narrows to my plans or to plans shared with commons', async () => {
    at('')
    respond([
      { ...COUNTS[0], source: 'mine', commons: false },
      { ...COUNTS[1], source: 'mine', commons: true },
      { ...COUNTS[2], source: 'commons', commons: true },
      { ...COUNTS[3], source: 'org', commons: false }
    ])
    const page = at_page()
    await flush_promises()
    const whose = page.findAll('fieldset[aria-label="View"] select')[2]
    const titles = () =>
      page
        .findAll('section > article')
        .filter(cover => cover.attributes('hidden') === undefined)
        .map(cover => cover.get('[itemprop="headline"]').text())
        .sort()
    await whose.setValue('mine')
    expect(titles()).toEqual(['Empty plan', 'Finished plan'])
    await whose.setValue('commons')
    expect(titles()).toEqual(['Finished plan', 'Nearly there'])
  })

  it('combines a state with an area, and keeps both in the address', async () => {
    at('')
    respond(COUNTS)
    const page = at_page()
    await flush_promises()
    await page.get('fieldset[aria-label="View"] select').setValue('many')
    await page
      .get('nav[aria-label="Plans by area"]')
      .findAll('button')[1]
      .trigger('click')
    const shown = page
      .findAll('section > article')
      .filter(cover => cover.attributes('hidden') === undefined)
    expect(shown.length).toBe(0)
    at('?state=many&area=SEEQ')
    const second = at_page()
    await flush_promises()
    expect(
      second
        .findAll('section > article')
        .filter(cover => cover.attributes('hidden') === undefined)
        .map(cover => cover.get('[itemprop="headline"]').text())
    ).toEqual(['Big plan'])
  })

  it('opens on the dashboard the first time, with Dashboard first on the slider', async () => {
    at('', 'dashboard')
    const fetch = respond(PLACED)
    const page = at_page()
    await flush_promises()
    expect(fetch.mock.calls.some(([url]) => url === '/v1/vault/projects')).toBe(
      false
    )
    const slider = page.get('fieldset[aria-label="Plan view"]')
    expect(slider.attributes('data-view')).toBe('dashboard')
    expect(slider.findAll('a').map(link => link.text())).toEqual([
      'Dashboard',
      'Work',
      'Story'
    ])
  })

  it('reveals the dashboard view instead of leaving the page hidden', async () => {
    at('', 'dashboard')
    respond(PLACED)
    at_page()
    await flush_promises()
    expect(hide_until_drawn).toHaveBeenCalled()
    expect(reveal_diagrams).toHaveBeenCalled()
  })

  it('switches the view and remembers it with arrow keys on the slider', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const slider = page.get('fieldset[aria-label="Plan view"]')
    await slider
      .get('[data-view="dashboard"]')
      .trigger('keydown', { key: 'ArrowRight' })
    await flush_promises()
    expect(slider.attributes('data-view')).toBe('work')
    expect(plan_view.value).toBe('work')
    await slider
      .get('[data-view="work"]')
      .trigger('keydown', { key: 'ArrowLeft' })
    await flush_promises()
    expect(slider.attributes('data-view')).toBe('dashboard')
    expect(plan_view.value).toBe('dashboard')
  })

  it('switches the view with left and right arrows anywhere on the page', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
    expect(plan_view.value).toBe('work')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('dashboard')
    expect(plan_view.value).toBe('dashboard')
  })

  it('turns the slider even when another listener claims the arrow', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const claim = event => event.preventDefault()
    window.addEventListener('keydown', claim, true)
    const page = at_page()
    await flush_promises()
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true
      })
    )
    await flush_promises()
    window.removeEventListener('keydown', claim, true)
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
  })

  it('turns the slider with arrows while a filter select has focus', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const select = document.createElement('select')
    document.body.append(select)
    select.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true
      })
    )
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
    select.remove()
  })

  it('turns the slider with arrows when an empty chat input has focus', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const input = document.createElement('textarea')
    input.name = 'message'
    document.body.append(input)
    input.focus()
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    )
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
    input.value = 'typing'
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    )
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
    input.remove()
  })

  it('turns the slider on a horizontal touch swipe', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const article = page.get('article[aria-label="Plans"]')
    await article.trigger('touchstart', {
      touches: [{ clientX: 200, clientY: 200 }]
    })
    await article.trigger('touchend', {
      changedTouches: [{ clientX: 100, clientY: 202 }]
    })
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('work')
    await article.trigger('touchstart', {
      touches: [{ clientX: 100, clientY: 200 }]
    })
    await article.trigger('touchend', {
      changedTouches: [{ clientX: 200, clientY: 200 }]
    })
    await flush_promises()
    expect(
      page.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('dashboard')
  })

  it('sends the first Tab to the first visible card for a view', async () => {
    at('?work', 'work')
    respond([{ ...PLACED[0], archived: true }, PLACED[1], PLACED[2]])
    const page = mount(Planning, {
      attachTo: document.body,
      global: { stubs: { 'router-link': router_link_stub } }
    })
    await flush_promises()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
      bubbles: true
    })
    window.dispatchEvent(event)
    const first = page.get(
      'section[itemprop="hasPart"] > article:not([hidden])'
    ).element
    expect(focus.mock.contexts[0]).toBe(first)
    expect(first.getAttribute('tabindex')).toBe('-1')
    expect(event.defaultPrevented).toBe(true)
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    first.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true
      })
    )
    expect(click).toHaveBeenCalled()
  })

  it('sends Tab from the view slider to the first card too', async () => {
    at('', 'story')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const slider_link = page.get('[data-view="story"]').element
    slider_link.focus()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        cancelable: true,
        bubbles: true
      })
    )
    const first = page.get(
      'section[itemprop="hasPart"] > article:not([hidden])'
    ).element
    expect(focus.mock.contexts[0]).toBe(first)
  })

  it('remembers the view a person picks and opens on it next time', async () => {
    at('', 'dashboard')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    await page
      .get('fieldset[aria-label="Plan view"] [data-view="story"]')
      .trigger('click')
    expect(plan_view.value).toBe('story')
    page.unmount()
    vi.stubGlobal('location', { search: '', pathname: '/vault' })
    respond(PLACED)
    const again = at_page()
    await flush_promises()
    expect(
      again.get('fieldset[aria-label="Plan view"]').attributes('data-view')
    ).toBe('story')
  })

  it('draws the diagrams again when the story view goes back to work', async () => {
    at('')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    await page
      .get('fieldset[aria-label="Plan view"] [data-view="story"]')
      .trigger('click')
    await flush_promises()
    draw_diagrams.mockClear()
    await page
      .get('fieldset[aria-label="Plan view"] [data-view="work"]')
      .trigger('click')
    await flush_promises()
    expect(draw_diagrams).toHaveBeenCalled()
  })

  it('toggles between active and archived plans, each with its areas', async () => {
    at('')
    const replace = vi.spyOn(history, 'replaceState')
    respond([
      ...PLACED,
      ...['Old plan', 'Older plan'].map((title, n) => ({
        itemid: `/+1555/projects/old-${n}`,
        path: `Archive/Projects/music-${n}.md`,
        title,
        area: 'Music',
        source: 'mine',
        archived: true,
        diagram: null,
        nodes: { open: 0, done: 2, active: [], blocked: [] }
      }))
    ])
    const page = at_page()
    await flush_promises()
    const shown = () =>
      page
        .findAll('section > article')
        .filter(cover => cover.attributes('hidden') === undefined)
        .map(cover => cover.get('[itemprop="headline"]').text())
    const areas = () =>
      page
        .get('nav[aria-label="Plans by area"]')
        .findAll('button')
        .map(pill => pill.text())
    expect(shown()).toEqual(['Hosting', 'SEEQ leads', 'Halo', 'SEEQ models'])
    expect(areas()).toEqual(['All', 'My vault', 'SEEQ', 'hosting'])
    const include = page.get(
      'fieldset[aria-label="View"] > label > input[type="checkbox"]'
    )
    expect(include.element.checked).toBe(false)
    await include.setValue(true)
    expect(shown()).toEqual(['Old plan', 'Older plan'])
    expect(areas()).toEqual(['All', 'My vault'])
    expect(replace).toHaveBeenCalledWith(null, '', '/vault?archived=')
  })

  it('opens on the area the address names', async () => {
    at('?area=SEEQ')
    respond(PLACED)
    const page = at_page()
    await flush_promises()
    const covers = page.findAll('section > article')
    expect(covers[0].attributes('hidden')).toBeDefined()
    expect(covers[1].attributes('hidden')).toBeUndefined()
  })

  it('says so when the vault will not answer, and never stays hidden', async () => {
    at('')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500 }))
    )
    const page = at_page()
    await flush_promises()
    expect(page.get('p[role="status"]').text()).toBe(
      'Your projects could not load.'
    )
    expect(reveal_diagrams).toHaveBeenCalled()
  })

  it('c1, c2, c3, d1: shows plans on actors, orders by created, and links chat and terminal', async () => {
    at('')
    respond([
      { ...PLANS[0], created: '2026-11-01T00:00:00Z', actor: 'a-1' },
      { ...PLANS[1], created: '2026-11-20T00:00:00Z', actor: '' }
    ])
    const page = at_page()
    await flush_promises()
    const shown = () =>
      page
        .findAll('section > article')
        .filter(cover => cover.attributes('hidden') === undefined)
        .map(cover => cover.get('[itemprop="headline"]').text())
    const [show, sort] = page.findAll('fieldset[aria-label="View"] select')
    await show.setValue('actors')
    expect(shown()).toEqual(['Hosting'])
    const links = page
      .get('nav[aria-label="Hosting on its actor"]')
      .findAll('a')
    expect(links.map(link => link.attributes('href'))).toEqual([
      '/?actor=a-1&chat',
      '/terminal?actor=a-1'
    ])
    await show.setValue('')
    expect(shown()).toEqual(['Hosting', 'SEEQ leads'])
    await sort.setValue('created')
    expect(shown()).toEqual(['SEEQ leads', 'Hosting'])
  })

  it('p1: marks a plan whose actor is running, and no other', async () => {
    at('')
    current_user.value = { getIdToken: async () => 'token' }
    const plans = [
      { ...PLANS[0], actor: 'a-1' },
      { ...PLANS[1], actor: 'a-2' },
      {
        ...PLANS[0],
        itemid: '/+1555/projects/5',
        path: 'p5',
        title: 'Gone actor',
        actor: 'a-3'
      },
      {
        ...PLANS[0],
        itemid: '/+1555/projects/6',
        path: 'p6',
        title: 'No actor',
        actor: ''
      }
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async url => ({
        ok: true,
        status: 200,
        text: async () => plans_html(plans),
        json: async () => ({
          actors: [
            { id: 'a-1', state: 'running' },
            { id: 'a-2', state: 'idle' }
          ]
        }),
        url
      }))
    )
    const page = at_page()
    await flush_promises()
    const marked = page
      .findAll('section > article')
      .filter(cover => cover.find('[aria-label="Actor running"]').exists())
      .map(cover => cover.get('[itemprop="headline"]').text())
    expect(marked).toEqual(['Hosting'])
    current_user.value = null
  })
})
