#!/usr/bin/env node
/**
 * i2: a read image in a session shrinks to a thumbnail in place, so the
 * session keeps a rough picture and its whole context in one file. Only the
 * image's data and type change; every other byte stays.
 *
 *   node .pi/bin/sessions/thumbs.js <session page>...
 */
import { readFileSync as read, renameSync as rename, writeFileSync as write } from 'node:fs'
import { randomUUID as random_uuid } from 'node:crypto'
import { createRequire as create_require } from 'node:module'
import { join } from 'node:path'
import { gunzipSync as gunzip, gzipSync as gzip } from 'node:zlib'

const require = create_require(join(import.meta.dirname, '../../../apps/realness/package.json'))
const sharp = require('sharp')

/** The longest side of a thumbnail, in pixels. */
export const THUMB_SIZE = 400
const QUALITY = 60
const READ_ROW = '<span itemprop="toolName">read</span>'
const IMAGE = /<span itemprop="data">([A-Za-z0-9+/=]+)<\/span><span itemprop="mimeType">([^<]+)<\/span>/g

/**
 * One image as a thumbnail, or null when it is small already.
 * @param {string} data base64
 * @returns {Promise<string | null>}
 */
const thumb = async data => {
  const input = Buffer.from(data, 'base64')
  const { width = 0, height = 0 } = await sharp(input).metadata()
  if (Math.max(width, height) <= THUMB_SIZE) return null
  const output = await sharp(input)
    .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'inside' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: QUALITY })
    .toBuffer()
  return output.toString('base64')
}

/**
 * Shrink every read-tool image in a session page's text.
 * @param {string} text
 * @returns {Promise<string>}
 */
export const shrink_text = async text => {
  const lines = text.split('\n')
  for (const [index, line] of lines.entries()) {
    if (!line.includes(READ_ROW) || !line.includes('itemprop="type">image</span>')) continue
    const found = [...line.matchAll(IMAGE)]
    const small = await Promise.all(found.map(([, data]) => thumb(data)))
    let next = line
    for (const [at, [whole]] of found.entries())
      if (small[at])
        next = next.replace(
          whole,
          `<span itemprop="data">${small[at]}</span><span itemprop="mimeType">image/jpeg</span>`
        )
    lines[index] = next
  }
  return lines.join('\n')
}

/**
 * Shrink one session file in place, atomically.
 * @param {string} path
 * @returns {Promise<'shrunk' | 'unchanged'>}
 */
export const shrink_file = async path => {
  const text = gunzip(read(path)).toString('utf8')
  const small = await shrink_text(text)
  if (small === text) return 'unchanged'
  const temporary = `${path}.shrinking-${random_uuid()}`
  write(temporary, gzip(small), { flag: 'wx', mode: 0o600 })
  rename(temporary, path)
  return 'shrunk'
}

const run = async () => {
  for (const path of process.argv.slice(2)) console.log(`${await shrink_file(path)} ${path}`)
}

if (process.argv[1] === import.meta.filename) await run()
