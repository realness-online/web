import { useRoute as use_route } from 'vue-router'
import { merge_poster_hidden_symbols } from '@/utils/poster-canvas'
import { poster_svg, save_poster_beside } from '@/utils/poster-plan'

const SVG = 'http://www.w3.org/2000/svg'

/**
 * The poster with its layers: the page keeps each layer's `<symbol>` in a
 * hidden sibling svg, so a copy of the element alone points at nothing. The
 * pen mounts its overlay inside the poster; the file keeps none of it.
 * @param {Element} element
 */
const whole_poster = element => {
  const copy = /** @type {Element} */ (element.cloneNode(true))
  copy.querySelectorAll('[data-v-app]').forEach(tool => tool.remove())
  if (!copy.querySelector('defs'))
    copy.prepend(document.createElementNS(SVG, 'defs'))
  merge_poster_hidden_symbols(
    /** @type {SVGSVGElement} */ (copy),
    /** @type {SVGSVGElement} */ (element),
    id => Boolean(id)
  )
  return copy
}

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
  await save_poster_beside({ path, svg: poster_svg(whole_poster(element)) })
  return path
}

/** The page's own save target, read once where the pen lives. */
export const use_poster_save = () => {
  const route = use_route()
  return element => save_poster_where(element, route?.query ?? null)
}
