import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vitest'
import { flushPromises as flush_promises, mount } from '@vue/test-utils'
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

const conflict = {
  file: 'vault/note.md',
  copy: 'vault/note.conflict.md',
  found: '2026-12-16T10:00:00.000Z',
  was: 'base-version',
  here: 'mac-version',
  there: 'cloud-version'
}

describe('a5: the Waiting list on the Vault page', () => {
  let pages
  before_each(() => {
    localStorage.me = '/+1628'
    pages = {
      'Waiting.html': item_html('change', change),
      'vault/Waiting.html': item_html('waiting', {
        path: change.path,
        at: change.at,
        reasons: 'it carries a script'
      }),
      conflicts: '',
      preview: ''
    }
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (url === '/v1/quarantine/approve') {
        pages['Waiting.html'] = ''
        return new Response('{}', { status: 200 })
      }
      if (url === '/v1/conflicts')
        return new Response(pages.conflicts, { status: 200 })
      if (url.startsWith('/v1/conflicts/preview'))
        return new Response(pages.preview, { status: 200 })
      if (url === '/v1/conflicts/resolve') {
        pages.conflicts = ''
        return new Response('{}', { status: 200 })
      }
      if (url.endsWith('/vault/Waiting.html'))
        return new Response(pages['vault/Waiting.html'], { status: 200 })
      if (url.endsWith('/quarantine/Waiting.html'))
        return new Response(pages['Waiting.html'], { status: 200 })
      if (url.endsWith('run.sh'))
        return new Response('echo hi', { status: 200 })
      return new Response('', { status: 404, ...init })
    })
  })
  after_each(() => vi.restoreAllMocks())

  it('groups waiting files by actor and plan, signed in as the person', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.find('h3').text()).toBe('a')
    expect(wrapper.find('header p').text()).toContain('changed 1 file,')
    expect(wrapper.find('menu button strong').text()).toBe('Admit 1 file')
    expect(wrapper.find('details details summary code').text()).toBe(
      'vault/Projects/a/run.sh'
    )
    expect(fetch.mock.calls[0][0]).toBe(
      '/v1/people/+1628/quarantine/Waiting.html'
    )
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Bearer tok')
  })

  it('says in plain words why a file waits', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.text()).toContain('1 wait: the page has a script')
  })

  it('opening a file shows what it holds', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    const details = wrapper.find('details details')
    details.element.open = true
    await details.trigger('toggle')
    await flush_promises()
    expect(wrapper.find('pre').text()).toBe('echo hi')
  })

  it('Approve sends the verdict, and the file leaves the list', async () => {
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flush_promises()
    const sent = fetch.mock.calls.find(
      ([url]) => url === '/v1/quarantine/approve'
    )
    expect(JSON.parse(sent[1].body)).toEqual({
      path: change.path,
      at: change.at
    })
    expect(wrapper.find('menu button').exists()).toBe(false)
    expect(wrapper.text()).toContain('Admitted')
  })

  it('tells the page the new count after a verdict', async () => {
    const counts = []
    const listen = event => counts.push(event.detail)
    globalThis.addEventListener('realness-waiting-count', listen)
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper.findAll('menu button')[0].trigger('click')
    await flush_promises()
    expect(counts).toEqual([1, 0])
    globalThis.removeEventListener('realness-waiting-count', listen)
  })

  it('shows nothing when no file waits', async () => {
    pages['Waiting.html'] = ''
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.find('section').exists()).toBe(false)
  })

  it('groups conflicts by burst and says what happened to each file', async () => {
    pages['Waiting.html'] = ''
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
    const wrapper = mount(Waiting)
    await flush_promises()
    expect(wrapper.findAll('h3').map(h3 => h3.text())).toEqual([
      'Note, seeq hub',
      'Old'
    ])
    expect(wrapper.text()).not.toContain('mac-version')
    expect(wrapper.text()).toContain(
      'The Mac copy has everything, plus 3 lines more.'
    )
    expect(wrapper.text()).toContain(
      '2 lines only on the Mac, 1 line only in the cloud'
    )
    expect(wrapper.text()).toContain('You deleted this on the Mac.')
    const labels = wrapper.findAll('li li button').map(button => button.text())
    expect(labels).toEqual([
      'Keep the Mac copy',
      'Keep both as two files',
      'Keep the Mac copy',
      'Use the cloud copy',
      'Leave it deleted',
      'Bring it back'
    ])
  })

  it('a safe choice runs at once and says what it did', async () => {
    pages['Waiting.html'] = ''
    pages.conflicts = item_html('sync-conflict', {
      ...conflict,
      mine_size: '20',
      theirs_size: '10',
      mine_only: '3',
      theirs_only: '0'
    })
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper.find('li li button').trigger('click')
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
    pages['Waiting.html'] = ''
    pages.conflicts = item_html('sync-conflict', {
      ...conflict,
      mine_size: '20',
      theirs_size: '20',
      mine_only: '2',
      theirs_only: '1'
    })
    const wrapper = mount(Waiting)
    await flush_promises()
    await wrapper
      .findAll('button')
      .find(button => button.text() === 'Use the cloud copy')
      .trigger('click')
    expect(
      fetch.mock.calls.some(([url]) => url === '/v1/conflicts/resolve')
    ).toBe(false)
    await wrapper
      .findAll('button')
      .find(
        button =>
          button.text() === 'Use the cloud copy, lose 2 lines from the Mac'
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
    pages['Waiting.html'] = ''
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
    const wrapper = mount(Waiting)
    await flush_promises()
    const details = wrapper.find('details')
    details.element.open = true
    await details.trigger('toggle')
    await flush_promises()
    expect(wrapper.findAll('details li').map(li => li.text())).toEqual(['mine'])
  })
})
