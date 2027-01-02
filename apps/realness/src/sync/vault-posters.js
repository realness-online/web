/**
 * One blog diagram from the vault's `Areas/Blog/diagrams`. Only an SVG whose
 * name stays in that folder is read.
 */
import { readFile as read_file } from 'node:fs/promises'
import { join } from 'node:path'
import { without_top_block } from '../files/preview-styles.js'

const DIAGRAMS = 'Areas/Blog/diagrams'
const NAME = /^[^/\\]+\.svg$/i

/**
 * The bare SVG of one of the owner's posters, named `<created>.svg`, or null.
 * @param {{ poster: (itemid: string) => Promise<{ text: string } | null> } | null} held
 * @param {string | null | undefined} owner
 * @param {unknown} name
 * @returns {Promise<string | null>}
 */
export const owner_poster = async (held, owner, name) => {
  const created = /^(\d+)\.svg$/.exec(String(name))?.[1]
  const found =
    created && held && owner
      ? await held.poster(`/${owner}/posters/${created}`)
      : null
  return found ? without_top_block(found.text) : null
}

/**
 * One blog diagram from the vault's `Areas/Blog/diagrams`, read by name.
 * @param {string} dir vault folder
 * @param {unknown} name
 * @returns {Promise<string | null>}
 */
export const diagram_svg = (dir, name) => {
  if (typeof name !== 'string' || !NAME.test(name)) return Promise.resolve(null)
  return read_file(join(dir, DIAGRAMS, name), 'utf8').catch(() => null)
}
