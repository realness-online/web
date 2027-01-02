import { describe, expect, it, vi } from 'vite-plus/test'
import { upload } from '@/utils/serverless'
import { use_poster_on_article, with_img } from '@/blog/pick-poster'

vi.mock('@/utils/serverless', () => ({ upload: vi.fn(async () => {}) }))

describe('@/blog/pick-poster use_poster_on_article', () => {
  it('writes only the poster itemid into the article, and saves no copy', async () => {
    await use_poster_on_article({
      me: '/+1555',
      poster_id: '/+1555/posters/20',
      path: 'Areas/Blog/2026/a.md',
      text: '---\ntitle: A\n---\nBody\n'
    })
    expect(upload).toHaveBeenCalledTimes(1)
    const [key, blob] = vi.mocked(upload).mock.calls[0]
    expect(key).toBe('people/+1555/vault/Areas/Blog/2026/a.md')
    expect(await blob.text()).toBe(
      '---\ntitle: A\nimg: "/+1555/posters/20"\n---\nBody\n'
    )
  })
})

describe('@/blog/pick-poster with_img', () => {
  it('replaces the img an article names', () => {
    const text = '---\ntitle: Rain\nimg: old.svg\n---\n\nBody\n'
    expect(with_img(text, 'new.svg')).toBe(
      '---\ntitle: Rain\nimg: "new.svg"\n---\n\nBody\n'
    )
  })

  it('adds an img to an article without one', () => {
    const text = '---\ntitle: Rain\n---\nBody\n'
    expect(with_img(text, 'Scott @ Monday - 1.svg')).toBe(
      '---\ntitle: Rain\nimg: "Scott @ Monday - 1.svg"\n---\nBody\n'
    )
  })

  it('gives a note with no frontmatter one', () => {
    expect(with_img('Body\n', 'a.svg')).toBe('---\nimg: "a.svg"\n---\nBody\n')
  })
})
