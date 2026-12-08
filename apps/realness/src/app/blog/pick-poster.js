/**
 * Putting one of a person's posters on an article: the poster is saved flat
 * into the vault's blog posters, and the article's `img` names it.
 */
import { split_frontmatter } from '#root/src/sync/frontmatter.js'
import {
  build_download_svg,
  get_filename_for_poster
} from '@/utils/export-poster'
import { as_query_id } from '@/utils/itemid'
import { directory, remove, upload } from '@/utils/serverless'

const BLOG_POSTERS = 'Areas/Blog/posters'

/**
 * The note's text with its `img` set to `name`.
 * @param {string} text
 * @param {string} name
 */
export const with_img = (text, name) => {
  const { front, body } = split_frontmatter(text)
  const line = `img: ${JSON.stringify(name)}`
  const lines = front ? front.split('\n') : []
  const at = lines.findIndex(one => one.startsWith('img:'))
  if (at === -1) lines.push(line)
  else lines[at] = line
  return `---\n${lines.join('\n')}\n---\n${body}`
}

/**
 * Older files of the poster `name` names: same created time, another owner name.
 * @param {string[]} names
 * @param {string} name
 */
export const stale_copies = (names, name) => {
  const tail = name.slice(name.lastIndexOf(' - '))
  return names.filter(one => one !== name && one.endsWith(tail))
}

/**
 * @param {{ me: string, poster_id: import('@/types').Id, path: string, text: string }} pick
 * @returns {Promise<string>} the poster's file name
 */
export const use_poster_on_article = async ({ me, poster_id, path, text }) => {
  const shown = document.getElementById(as_query_id(poster_id))
  if (!(shown instanceof SVGSVGElement)) throw new Error('poster not drawn')
  const svg = new XMLSerializer().serializeToString(build_download_svg(shown))
  const name = await get_filename_for_poster(poster_id, 'svg')
  const vault = `people${me}/vault`
  await upload(
    `${vault}/${BLOG_POSTERS}/${name}`,
    new Blob([svg], { type: 'image/svg+xml' })
  )
  const listed = await directory(`${vault}/${BLOG_POSTERS}/`)
  const names = (listed?.items ?? []).map(item => item.name)
  await Promise.all(
    stale_copies(names, name).map(old =>
      remove(`${vault}/${BLOG_POSTERS}/${old}`)
    )
  )
  await upload(
    `${vault}/${path}`,
    new Blob([with_img(text, name)], { type: 'text/markdown' })
  )
  return name
}
