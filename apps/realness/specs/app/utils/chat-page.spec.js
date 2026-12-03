import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { answer_page_request, page_tool } from '@/utils/chat-page'
import { upload } from '@/utils/serverless'

vi.mock('@/utils/serverless', () => ({
  upload: vi.fn(() => Promise.resolve())
}))

vi.mock('@/utils/export-poster', () => ({
  build_download_svg: svg => svg.cloneNode(true),
  revalidate_poster_files: () => Promise.resolve(),
  wait_for_poster_export_ready: () => Promise.resolve()
}))

vi.mock('@/components/posters/as-figure.vue', () => ({ default: {} }))

vi.mock('@/utils/poster-render', () => ({
  poster_container: () => document.createElement('div'),
  mount_poster: vi.fn(async itemid => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('itemid', itemid)
    svg.innerHTML = '<symbol id="rocks"></symbol>'
    return { svg, unmount: () => {} }
  })
}))

const THOUGHT = '/+1/thoughts/1795991898382'
const POSTER = '/+1/posters/1795991898382'

const show_thought = () => {
  document.body.innerHTML = `<section aria-label="Current page"><section itemscope itemtype="/thoughts" itemid="${THOUGHT}"><figure><svg itemscope itemtype="/posters" itemid="${POSTER}"></svg></figure><div itemscope itemid="/+1/statements/1795991898383"><p itemprop="statement">Cafe</p></div></section></section>`
}

after_each(() => {
  document.body.innerHTML = ''
  vi.mocked(upload).mockClear()
})

describe('chat page', () => {
  it('d10: query finds what matches a selector, with its itemid and text', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'query', selector: '[itemid]' },
        '/+1'
      )
    )
    expect(answer.result.total).toBe(3)
    expect(answer.result.matches[0]).toEqual({
      id: THOUGHT,
      type: '/thoughts',
      text: 'Cafe'
    })
    expect(answer.result.matches[1]).toEqual({ id: POSTER, type: '/posters' })
  })

  it('d10: query with no selector lists the page items and caps them', async () => {
    show_thought()
    const tool = page_tool(() => '/+1')
    const answer = JSON.parse(
      (await tool.execute({ action: 'query', limit: 1 })).output[0].text
    )
    expect(answer.total).toBe(2)
    expect(answer.matches).toHaveLength(1)
  })

  it('d10: query leaves a draft out', async () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><form><p itemscope itemtype="/statements" itemid="/+1/statements/9"></p></form></section>'
    const answer = JSON.parse(
      await answer_page_request({ id: '1', action: 'query' }, '/+1')
    )
    expect(answer.result).toEqual({ matches: [], total: 0 })
  })

  it('reads a thought as its posters and statements', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'read', itemid: THOUGHT },
        '/+1'
      )
    )
    expect(answer).toEqual({
      id: '1',
      result: {
        id: THOUGHT,
        type: 'thoughts',
        posters: [POSTER],
        statements: [{ id: '/+1/statements/1795991898383', statement: 'Cafe' }]
      }
    })
  })

  it('reads any other item as its microdata', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '2', action: 'read', itemid: '/+1/statements/1795991898383' },
        '/+1'
      )
    )
    expect(answer.result).toEqual({
      id: '/+1/statements/1795991898383',
      type: 'thoughts',
      statement: 'Cafe'
    })
  })

  it('saves a thought’s posters as SVG in its thought folder', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '3', action: 'save', itemid: THOUGHT },
        '/+1'
      )
    )
    const [path] = answer.result.saved
    expect(path).toMatch(/^people\/\+1\/vault\/Thoughts\/.+ — Cafe\/.+\.svg$/)
    expect(vi.mocked(upload).mock.calls[0][0]).toBe(path)
  })

  it('saves each poster whole, drawn off the page, under its own id', async () => {
    document.body.innerHTML = `<section aria-label="Current page"><section itemscope itemtype="/thoughts" itemid="${THOUGHT}"><svg itemscope itemtype="/posters" itemid="${POSTER}"></svg><svg itemscope itemtype="/posters" itemid="/+1/posters/1795991898999"></svg></section></section>`
    const sent = []
    const answer = JSON.parse(
      await answer_page_request(
        { id: '5', action: 'save', itemid: THOUGHT },
        '/+1',
        line => sent.push(JSON.parse(line))
      )
    )
    const names = answer.result.saved.map(path => path.split('/').at(-1))
    expect(names).toEqual(['1795991898382.svg', '1795991898999.svg'])
    const texts = await Promise.all(
      vi.mocked(upload).mock.calls.map(([, blob]) => blob.text())
    )
    expect(texts.every(text => text.includes('id="rocks"'))).toBe(true)
    expect(sent).toEqual([
      { id: '5', working: true },
      { id: '5', working: true }
    ])
  })

  it('says when the item is not on the page', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '4', action: 'read', itemid: '/+1/thoughts/9' },
        '/+1'
      )
    )
    expect(answer).toEqual({
      id: '4',
      error: '/+1/thoughts/9 is not on the page'
    })
  })
})

describe('page_tool', () => {
  it('saves a poster from the page for Explorer', async () => {
    show_thought()
    const tool = page_tool(() => '/+1')
    const { output } = await tool.execute({ action: 'save', itemid: POSTER })
    expect(JSON.parse(output[0].text).saved[0]).toMatch(
      /^people\/\+1\/vault\/Thoughts\//
    )
    expect(upload).toHaveBeenCalledOnce()
  })
})
