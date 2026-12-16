import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import { createRequire as create_require } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { gunzipSync as gunzip, gzipSync as gzip } from 'node:zlib'
import { shrink_file, shrink_text, THUMB_SIZE } from '../../sessions/thumbs.js'

const require = create_require(join(import.meta.dirname, '../../../../apps/realness/package.json'))
const sharp = require('sharp')

const png = async (width, height) =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#336699' } })
      .png()
      .toBuffer()
  ).toString('base64')

const image = (data, type = 'image/png') =>
  `<li><div itemscope><span itemprop="type">image</span><span itemprop="data">${data}</span><span itemprop="mimeType">${type}</span></div></li>`

const page = async () => {
  const big = await png(1200, 800)
  return [
    '<link rel="stylesheet" href="https://realness.online/style.css">',
    `<article><span itemprop="role">toolResult</span><span itemprop="toolName">read</span><ol itemprop="content"><li><pre itemprop="text">Read image file [image/png]</pre></li>${image(big)}</ol></article>`,
    `<article><span itemprop="role">user</span><ol itemprop="content">${image(big)}</ol></article>`,
    '<article><span itemprop="role">assistant</span><pre itemprop="text">It shows a blue box.</pre></article>',
    ''
  ].join('\n')
}

const data_of = line => line.match(/itemprop="data">([^<]+)</)[1]

it('i2: a read image shrinks to a thumbnail; every other line stays byte-identical', async () => {
  const text = await page()
  const small = await shrink_text(text)
  const [before, after] = [text.split('\n'), small.split('\n')]
  assert.equal(after.length, before.length)
  for (const at of [0, 2, 3, 4]) assert.equal(after[at], before[at])
  assert.match(after[1], /itemprop="mimeType">image\/jpeg</)
  assert.equal(
    after[1].replace(/itemprop="data">[^<]+<\/span><span itemprop="mimeType">[^<]+/, ''),
    before[1].replace(/itemprop="data">[^<]+<\/span><span itemprop="mimeType">[^<]+/, '')
  )
  const { width, height } = await sharp(Buffer.from(data_of(after[1]), 'base64')).metadata()
  assert.equal(Math.max(width, height), THUMB_SIZE)
  assert.ok(data_of(after[1]).length < data_of(before[1]).length)
})

it('i2: a second pass changes nothing', async () => {
  const small = await shrink_text(await page())
  assert.equal(await shrink_text(small), small)
})

it('i2: a session file shrinks in place', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'thumbs-')), 'one.html.gz')
  write(file, gzip(await page()))
  assert.equal(await shrink_file(file), 'shrunk')
  assert.match(gunzip(read(file)).toString('utf8'), /image\/jpeg/)
  assert.equal(await shrink_file(file), 'unchanged')
})
