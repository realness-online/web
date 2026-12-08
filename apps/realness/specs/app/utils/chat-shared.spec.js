import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vitest'
import { shared_tool } from '@/utils/chat-shared'

const page = path =>
  `<article itemscope itemtype="/page"><dl><dt>path</dt><dd><span itemprop="path">${path}</span></dd></dl></article>\n`

describe('@/utils/chat-shared', () => {
  let calls
  before_each(() => {
    calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        calls.push({ url, auth: init.headers.authorization })
        if (url === '/v1/orgs')
          return Response.json({
            orgs: [
              {
                name: '+share-more-stories',
                title: 'Share More Stories',
                short: 'SMS'
              },
              { name: '+family' }
            ]
          })
        if (url.startsWith('/v1/search?'))
          return new Response(page('orgs/+share-more-stories/data/a.html'))
        if (url === '/v1/orgs/+share-more-stories/data/a.html')
          return new Response('<p>refund</p>')
        return new Response('', { status: 404 })
      })
    )
  })
  after_each(() => vi.unstubAllGlobals())

  const tool = shared_tool(async () => 'tok')
  const run = async params => (await tool.execute(params)).output[0].text

  it('o1: lists the orgs with their titles and short names', async () => {
    expect(await run({ action: 'orgs' })).toBe(
      'orgs/+share-more-stories/ Share More Stories (SMS)\norgs/+family/'
    )
    expect(calls[0].auth).toBe('Bearer tok')
  })

  it('q3: searches one org folder on the server and lists the paths', async () => {
    expect(
      await run({
        action: 'search',
        folder: 'orgs/+share-more-stories',
        query: 'refund story',
        limit: 50
      })
    ).toBe('orgs/+share-more-stories/data/a.html')
    const asked = new URL(calls[0].url, 'http://x').searchParams
    expect(asked.get('folder')).toBe('orgs/+share-more-stories/')
    expect(asked.get('q')).toBe('refund story')
    expect(asked.get('limit')).toBe('20')
  })

  it('q3: reads an org page, and nothing outside orgs', async () => {
    expect(
      await run({
        action: 'read',
        path: 'orgs/+share-more-stories/data/a.html'
      })
    ).toBe('<p>refund</p>')
    await expect(
      run({ action: 'read', path: 'people/+1/vault/a.md' })
    ).rejects.toThrow(/orgs\//)
  })

  it('q3: a refused read says so', async () => {
    await expect(
      run({ action: 'read', path: 'orgs/+other/a.html' })
    ).rejects.toThrow(/404/)
  })
})
