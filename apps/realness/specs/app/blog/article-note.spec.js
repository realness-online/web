import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { article_note } from '@/blog/vault-blog'

const notes = {
  'Areas/Blog/2026/rain.md': '---\nitemid: "/+1/articles/1"\n---\nRain\n',
  'Areas/Blog/2026/orchestration.md':
    '---\nitemid: "/+1/articles/2"\nimg: a.svg\n---\nWork\n'
}

vi.mock('@/utils/vault-items', () => ({
  read_articles: () => Object.keys(notes).map(path => ({ path })),
  read_note: page => ({ text: page })
}))

describe('@/blog/vault-blog article_note', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('finds the article whose itemid matches, plus sign and all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async url => {
        const path = new URL(url, 'http://x').searchParams.get('path')
        return new Response(path ? notes[path] : '')
      })
    )
    expect(await article_note('/+1/articles/2', null)).toEqual({
      path: 'Areas/Blog/2026/orchestration.md',
      text: notes['Areas/Blog/2026/orchestration.md']
    })
    expect(await article_note('/+1/articles/9', null)).toBeNull()
  })
})
