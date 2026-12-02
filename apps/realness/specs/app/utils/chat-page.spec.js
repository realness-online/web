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
  wait_for_poster_export_ready: () => Promise.resolve()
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
