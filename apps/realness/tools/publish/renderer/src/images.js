import sharp from 'sharp'
import {
  readdir,
  readFile as read_file,
  writeFile as write_file,
  mkdir
} from 'node:fs/promises'
import { join } from 'node:path'
import { OG_HEIGHT, OG_WIDTH } from './og.js'
import { poster_name } from './poster-name.js'

/** @typedef {ReturnType<typeof create_images>} Images */

/**
 * Image caches belong to one build, never to the watcher process.
 * @param {string} default_poster
 */
export const create_images = default_poster => {
  const posters = 'static/posters'
  const output = 'dist/og'
  const poster_sizes = {}
  const og_images = new Map()

  const render_image = async name => {
    if (
      typeof name !== 'string' ||
      /[/\\]|\p{Cc}/u.test(name) ||
      !/\.svg$/i.test(name)
    )
      throw new Error(`invalid poster name: ${name}`)
    const out_name = name.replace(/\.svg$/i, '.jpg')
    const path = `/og/${encodeURIComponent(out_name)}`
    await mkdir(output, { recursive: true })
    const svg = await read_file(join(posters, name), 'utf8')
    const complete_svg =
      svg.includes('id="background"') && !svg.includes('href="#background"')
        ? svg.replace(
            /(<svg\b[^>]*>)/,
            '$1<use itemprop="background" href="#background"/>'
          )
        : svg
    const buffer = await sharp(Buffer.from(complete_svg), { density: 150 })
      .resize(OG_WIDTH, OG_HEIGHT, { fit: 'cover', position: 'centre' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer()
    await write_file(join(output, out_name), buffer)
    return path
  }

  return {
    poster_sizes,
    /** Cache the pending render too: parallel articles share one raster operation. @param {string} [img] */
    raster_og_image(img) {
      const chosen = img || default_poster
      const name = poster_name(
        /\.html$/i.test(chosen) ? default_poster : chosen
      )
      if (!og_images.has(name)) og_images.set(name, render_image(name))
      return og_images.get(name)
    },

    async load_poster_sizes() {
      const names = (await readdir(posters)).filter(name =>
        name.endsWith('.svg')
      )
      const svgs = await Promise.all(
        names.map(name => read_file(join(posters, name), 'utf8'))
      )
      names.forEach((name, index) => {
        const box = svgs[index].match(
          /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/
        )
        if (box)
          poster_sizes[name] = { width: Number(box[1]), height: Number(box[2]) }
      })
    }
  }
}
