/**
 * b5: the blog page wears the published blog's styles and leaves the app's
 * root size alone, so the header keeps its size.
 */
import { afterEach as after_each, describe, expect, it } from 'vite-plus/test'
import { apply_blog_style, clear_blog_style } from '@/blog/blog-style'

const setup = () => {
  document.body.innerHTML = '<main id="realness"></main>'
  document.documentElement.style.fontSize = '21.28px'
}

after_each(() => {
  document.body.innerHTML = ''
  document.documentElement.style.fontSize = ''
  document.querySelector('style#blog-style')?.remove()
})

describe('@/blog/blog-style', () => {
  it('marks the app page as a blog page and installs the stylesheet', () => {
    setup()
    apply_blog_style()
    apply_blog_style()
    expect(
      document.querySelector('main#realness').hasAttribute('data-blog')
    ).toBe(true)
    expect(document.querySelectorAll('style#blog-style')).toHaveLength(1)
  })

  it('leaves the app root size alone', () => {
    setup()
    apply_blog_style()
    expect(document.documentElement.style.fontSize).toBe('21.28px')
    clear_blog_style()
    expect(
      document.querySelector('main#realness').hasAttribute('data-blog')
    ).toBe(false)
    expect(document.documentElement.style.fontSize).toBe('21.28px')
  })
})
