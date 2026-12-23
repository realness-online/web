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

import FeedCard from '@/components/feed-card.vue'
import { feeds_html } from '#root/src/sync/feeds.js'

enable_auto_unmount(after_each)
after_each(() => vi.unstubAllGlobals())

const FEEDS = feeds_html({
  source: [
    {
      name: 'news.ycombinator.com',
      count: 57,
      last: '2026-12-01',
      notes: [
        {
          id: '/+1/sources/1',
          title: 'Antimemetics',
          ts: '2026-12-01',
          image: 'https://i.ytimg.com/vi/x/maxresdefault.jpg',
          host: 'youtube.com',
          description: 'A short line about the talk.'
        }
      ]
    }
  ],
  topic: [],
  quiet: [
    {
      name: 'svg',
      count: 25,
      last: '2020-10-23',
      notes: [{ id: '/+1/sources/2', title: 'SVG paths', ts: '2020-10-23' }]
    }
  ]
})

describe('@/components/feed-card', () => {
  it('f3: lists each site with its count and links its notes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, text: async () => FEEDS }))
    )
    const page = mount(FeedCard, { props: { feed: 'source', title: 'Sites' } })
    await flush_promises()
    expect(page.find('summary strong').text()).toBe('news.ycombinator.com')
    expect(page.find('summary small').text()).toBe('57 notes')
    expect(page.find('li a').attributes('href')).toBe('/vault/+1/sources/1')
    expect(page.find('li img').attributes('src')).toBe(
      'https://i.ytimg.com/vi/x/maxresdefault.jpg'
    )
    expect(page.find('li time').attributes('datetime')).toBe('2026-12-01')
    expect(page.find('li [itemprop="provider"]').text()).toBe('youtube.com')
    expect(page.find('li [itemprop="description"]').text()).toBe(
      'A short line about the talk.'
    )
  })

  it('f3: a quiet topic says when it was last saved; an empty feed hides', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, text: async () => FEEDS }))
    )
    const quiet = mount(FeedCard, { props: { feed: 'quiet', title: 'Quiet' } })
    const topic = mount(FeedCard, { props: { feed: 'topic', title: 'Topics' } })
    await flush_promises()
    expect(quiet.find('summary small').text()).toBe('25 notes, last 2020')
    expect(topic.find('article').exists()).toBe(false)
  })
})
