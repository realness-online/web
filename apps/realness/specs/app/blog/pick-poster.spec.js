import { describe, expect, it } from 'vite-plus/test'
import { stale_copies, with_img } from '@/blog/pick-poster'

describe('@/blog/pick-poster stale_copies', () => {
  it('finds the same poster saved under an older owner name', () => {
    const name = 'Scott @ Friday evening, June 5 - 1780715551093.svg'
    const names = [
      name,
      'Scott Fryxell @ Friday evening, June 5 - 1780715551093.svg',
      'Scott Fryxell @ Monday evening, June 8 - 1780999999999.svg'
    ]
    expect(stale_copies(names, name)).toEqual([
      'Scott Fryxell @ Friday evening, June 5 - 1780715551093.svg'
    ])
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
