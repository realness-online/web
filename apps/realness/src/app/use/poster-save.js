import { useRoute as use_route } from 'vue-router'
import { poster_svg, save_poster_beside } from '@/utils/poster-plan'

/**
 * Where this poster's file sits beside a plan, from `?save=` on the page's own
 * url; absent when the poster is not one a plan shows.
 * @returns {string | null}
 */
export const save_path_of = query => {
  const path = typeof query?.save === 'string' ? query.save : ''
  return path.startsWith('people/') && path.endsWith('.svg') ? path : null
}

/**
 * Saves the poster element, subjects and all, to the plan's folder. A poster
 * with no `?save=` on its page keeps its shapes in the page only.
 * @param {Element | null | undefined} element
 * @param {{ save?: string } | null} query the page's query
 * @returns {Promise<string | null>} the path written, or null
 */
export const save_poster_where = async (element, query) => {
  const path = save_path_of(query)
  if (!path || !element) return null
  await save_poster_beside({ path, svg: poster_svg(element) })
  return path
}

/** The page's own save target, read once where the pen lives. */
export const use_poster_save = () => {
  const route = use_route()
  return element => save_poster_where(element, route?.query ?? null)
}
