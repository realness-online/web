import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { flushPromises as flush_promises, mount } from '@vue/test-utils'
import { item_html } from '#root/lib/items.js'
import ConflictCard from '@/components/conflict-card.vue'

vi.mock('@/utils/settled-user', () => ({ settled_token: async () => 'tok' }))

const conflict = {
  file: 'vault/note.md',
  copy: 'vault/note.conflict.md',
  found: '2026-12-16T10:00:00.000Z',
  was: 'base-version',
  here: 'mac-version',
  there: 'cloud-version'
}

describe('the Sync conflicts card on the dashboard', () => {
  let pages
  before_each(() => {
    pages = { conflicts: '', preview: '' }
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === '/v1/conflicts')
        return new Response(pages.conflicts, { status: 200 })
      if (url.startsWith('/v1/conflicts/preview'))
        return new Response(pages.preview, { status: 200 })
      if (url === '/v1/conflicts/resolve') {
        pages.conflicts = ''
        return new Response('{}', { status: 200 })
      }
      return new Response('', { status: 404, ...init })
    })
  })
  after_each(() => vi.restoreAllMocks())

  it('shows the newest conflict as a card with plain choices', async () => {
    pages.conflicts =
      item_html('sync-conflict', {
        ...conflict,
        mine_size: '20',
        theirs_size: '10',
        mine_only: '3',
        theirs_only: '0'
      }) +
      item_html('sync-conflict', {
        ...conflict,
        file: 'vault/Projects/seeq-hub/index.md',
        copy: 'vault/Projects/seeq-hub/index.conflict.md',
        found: '2026-12-16T10:10:00.000Z',
        mine_size: '20',
        theirs_size: '20',
        mine_only: '2',
        theirs_only: '1'
      }) +
      item_html('sync-conflict', {
        ...conflict,
        file: 'vault/old.md',
        copy: 'vault/old.conflict.md',
        found: '2026-12-10T10:00:00.000Z',
        mine_size: '',
        theirs_size: '5',
        mine_only: '0',
        theirs_only: '1'
      })
    const wrapper = mount(ConflictCard)
    await flush_promises()
    expect(wrapper.get('h2').text()).toBe('Sync conflicts')
    expect(wrapper.get('h3').text()).toBe('seeq hub plan')
    expect(wrapper.text()).toContain(
      'Both changed: 2 lines only on the Mac, 1 line only in the cloud.'
    )
    expect(wrapper.findAll('menu button strong').map(b => b.text())).toEqual([
      'Keep both as two files',
      'Keep the Mac copy',
      'Use the cloud copy'
    ])
    expect(wrapper.text()).toContain('Loses 1 line from the cloud')
  })

  it('a safe choice runs at once and says what it did', async () => {
    pages.conflicts = item_html('sync-conflict', {
      ...conflict,
      mine_size: '20',
      theirs_size: '10',
      mine_only: '3',
      theirs_only: '0'
    })
    const wrapper = mount(ConflictCard)
    await flush_promises()
    await wrapper
      .findAll('menu button')
      .find(button => button.text().includes('Keep the Mac copy'))
      .trigger('click')
    await flush_promises()
    const sent = fetch.mock.calls.find(
      ([url]) => url === '/v1/conflicts/resolve'
    )
    expect(JSON.parse(sent[1].body).choice).toBe('mine')
    expect(wrapper.find('[role=status]').text()).toBe(
      'Kept the Mac copy. The cloud now matches it.'
    )
  })

  it('a choice that loses lines names the loss before it runs', async () => {
    pages.conflicts = item_html('sync-conflict', {
      ...conflict,
      mine_size: '20',
      theirs_size: '20',
      mine_only: '2',
      theirs_only: '1'
    })
    const wrapper = mount(ConflictCard)
    await flush_promises()
    await wrapper
      .findAll('button')
      .find(button => button.text().includes('Use the cloud copy'))
      .trigger('click')
    expect(
      fetch.mock.calls.some(([url]) => url === '/v1/conflicts/resolve')
    ).toBe(false)
    expect(wrapper.get('[role=alert]').text()).toContain(
      'this loses 2 lines from the Mac'
    )
    await wrapper
      .findAll('[role=alert] button')
      .find(button =>
        button.text().includes('Use the cloud copy, lose 2 lines from the Mac')
      )
      .trigger('click')
    await flush_promises()
    const sent = fetch.mock.calls.find(
      ([url]) => url === '/v1/conflicts/resolve'
    )
    expect(JSON.parse(sent[1].body)).toEqual({
      file: conflict.file,
      copy: conflict.copy,
      found: conflict.found,
      choice: 'theirs'
    })
    expect(wrapper.text()).toContain('The Mac now has the cloud copy.')
  })

  it('opening the differing lines shows them as words', async () => {
    pages.conflicts = item_html('sync-conflict', {
      ...conflict,
      mine_only: '1',
      theirs_only: '0',
      mine_size: '9',
      theirs_size: '5'
    })
    pages.preview =
      item_html('conflict-side', {
        side: 'mine',
        text: 'same\n<b>mine</b>\n'
      }) + item_html('conflict-side', { side: 'theirs', text: 'same\n' })
    const wrapper = mount(ConflictCard)
    await flush_promises()
    const details = wrapper.find('details')
    details.element.open = true
    await details.trigger('toggle')
    await flush_promises()
    expect(wrapper.findAll('details li').map(li => li.text())).toEqual(['mine'])
  })
})
