import fs from 'node:fs'
import path from 'node:path'
import { gzipSync as gzip_sync } from 'node:zlib'

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'])
const VIDEO_EXT = new Set(['mov', 'mp4', 'm4v', 'mkv', 'webm', 'avi'])

/**
 * What a file is, for tracing. Images trace directly, videos trace one frame,
 * and everything else gets no poster.
 *
 * @param {string} file
 * @returns {'image' | 'video' | 'other'}
 */
export const kind_of = file => {
  const ext = path.extname(file).slice(1).toLowerCase()
  if (IMAGE_EXT.has(ext)) return 'image'
  if (VIDEO_EXT.has(ext)) return 'video'
  return 'other'
}

/**
 * Every file under a folder, relative paths sorted, dotfiles skipped.
 *
 * @param {string} root
 * @returns {{ rel: string, abs: string, kind: 'image' | 'video' | 'other' }[]}
 */
export const list_sources = root => {
  const found = []
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(abs)
      else if (entry.isFile()) found.push({ rel: path.relative(root, abs), abs, kind: kind_of(abs) })
    }
  }
  walk(root)
  return found.sort((a, b) => a.rel.localeCompare(b.rel))
}

/**
 * Where a source's poster lives. The extension stays in the name so
 * `a.jpg` and `a.png` in one folder never share a poster.
 *
 * @param {string} out_root
 * @param {string} rel
 * @returns {{ svg: string }}
 */
export const poster_paths_for = (out_root, rel) => ({ svg: `${path.join(out_root, rel)}.svg` })

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const NAMES = { amp: '&', lt: '<', gt: '>', quot: '"' }
const SOURCE_PROPS = ['source', 'sha256', 'bytes']
const SOURCE_META = /<meta itemprop="(source|sha256|bytes)" content="([^"]*)"\/>/g

/**
 * The poster with its source facts as microdata on the poster item.
 *
 * @param {string} svg
 * @param {{ source: string, sha256: string, bytes: number }} facts
 * @returns {string}
 */
export const with_source = (svg, facts) => {
  const metas = SOURCE_PROPS.map(
    name => `<meta itemprop="${name}" content="${String(facts[name]).replace(/[&<>"]/g, c => ENTITIES[c])}"/>`
  ).join('')
  return svg.replace(/<svg\b[^>]*>/, open => `${open}${metas}`)
}

/**
 * The source facts a poster carries.
 *
 * @param {string} svg
 * @returns {{ source: string, sha256: string, bytes: number }}
 */
export const source_of = svg => {
  const facts = {}
  for (const [, name, value] of svg.matchAll(SOURCE_META))
    facts[name] = value.replace(/&(amp|lt|gt|quot);/g, (_, n) => NAMES[n])
  return { source: facts.source, sha256: facts.sha256, bytes: Number(facts.bytes) }
}

/**
 * Every poster under a folder, read from the posters themselves.
 *
 * @param {string} out_root
 * @returns {{ source: string, sha256: string, bytes: number, poster: string, svg_bytes: number, gzip_bytes: number }[]}
 */
export const read_posters = out_root =>
  list_sources(out_root)
    .filter(({ rel }) => rel.endsWith('.svg'))
    .map(({ rel, abs }) => {
      const svg = fs.readFileSync(abs, 'utf8')
      return {
        ...source_of(svg),
        poster: rel,
        svg_bytes: Buffer.byteLength(svg),
        gzip_bytes: gzip_sync(svg, { level: 9 }).length
      }
    })

/**
 * Split a list into `n` contiguous slices of near-equal length.
 *
 * @template T
 * @param {T[]} items
 * @param {number} n
 * @returns {T[][]}
 */
export const slices_of = (items, n) => {
  const count = Math.max(1, Math.min(n, items.length))
  const base = Math.floor(items.length / count)
  const rem = items.length % count
  const slices = []
  let cursor = 0
  for (let index = 0; index < count; index++) {
    const size = base + (index < rem ? 1 : 0)
    slices.push(items.slice(cursor, cursor + size))
    cursor += size
  }
  return slices
}
