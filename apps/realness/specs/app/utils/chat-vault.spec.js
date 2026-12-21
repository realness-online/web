import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { vault_tool } from '@/utils/chat-vault'

const hit = (path, title, text) =>
  `<article itemscope itemtype="/hit"><dl><dt>path</dt><dd><span itemprop="path">${path}</span></dd><dt>title</dt><dd><span itemprop="title">${title}</span></dd><dt>text</dt><dd><span itemprop="text">${text}</span></dd></dl></article>\n`

const note = (path, text) =>
  `<article itemscope itemtype="/note"><dl><dt>path</dt><dd><span itemprop="path">${path}</span></dd><dt>text</dt><dd><span itemprop="text">${text}</span></dd></dl></article>\n`

describe('@/utils/chat-vault', () => {
  after_each(() => vi.unstubAllGlobals())

  const setup = body => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        calls.push({ url, auth: init?.headers?.authorization })
        if (String(url).startsWith('/v1/vault/search?'))
          return new Response(body)
        if (String(url).startsWith('/v1/vault/note?')) return new Response(body)
        return new Response('', { status: 404 })
      })
    )
    const tool = vault_tool(async () => 'tok')
    const run = async params => (await tool.execute(params)).output[0].text
    return { calls, run }
  }

  it('m2: searches the signed-in person own vault through sync', async () => {
    const { calls, run } = setup(
      hit('Projects/graph-memory/index.md', 'Graph Memory', 'dash3 dashboard')
    )
    const text = await run({ action: 'search', query: 'dashboard', limit: 5 })
    const asked = new URL(calls[0].url, 'http://x').searchParams
    expect(asked.get('q')).toBe('dashboard')
    expect(asked.get('limit')).toBe('5')
    expect(calls[0].auth).toBe('Bearer tok')
    expect(text).toContain('Projects/graph-memory/index.md')
    expect(text).toContain('Graph Memory')
    expect(text).toContain('dash3 dashboard')
  })

  it('m2: reads one vault note by path', async () => {
    const { calls, run } = setup(note('Projects/foo.md', '# Foo\n\nPlan text.'))
    const text = await run({ action: 'read', path: 'Projects/foo.md' })
    expect(calls[0].url).toBe('/v1/vault/note?path=Projects%2Ffoo.md')
    expect(text).toBe('# Foo\n\nPlan text.')
  })
})
