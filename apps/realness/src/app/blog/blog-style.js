import renderer_css from '#root/tools/publish/renderer/static/style.css?inline'
import { limit_blog_css } from './blog-css'

const limited = limit_blog_css(renderer_css)
const MAIN = 'main#realness'

/** The blog page wears the published blog's styles. */
export const apply_blog_style = () => {
  document.querySelector(MAIN)?.setAttribute('data-blog', '')
  if (document.querySelector('style#blog-style')) return
  const style = document.createElement('style')
  style.id = 'blog-style'
  style.textContent = limited
  document.head.append(style)
}

/** The rest of the app wears its own. */
export const clear_blog_style = () => {
  document.querySelector(MAIN)?.removeAttribute('data-blog')
}
