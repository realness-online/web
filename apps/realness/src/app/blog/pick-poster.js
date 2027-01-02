/**
 * Putting one of a person's posters on an article: the article's `img` names
 * the poster by itemid.
 */
import { split_frontmatter } from '#root/src/sync/frontmatter.js'
import { upload } from '@/utils/serverless'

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
 * @param {{ me: string, poster_id: import('@/types').Id, path: string, text: string }} pick
 */
export const use_poster_on_article = ({ me, poster_id, path, text }) =>
  upload(
    `people${me}/vault/${path}`,
    new Blob([with_img(text, poster_id)], { type: 'text/markdown' })
  )
