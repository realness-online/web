/**
 * Splits a drawing into parts by its ink: ink pixels grouped by distance, one masked group per part.
 *   node ink-parts.js drawing.svg ink.png out.svg [gap=14] [min_area=20000]
 * ink.png is white where ink is darker than the paper near it, black elsewhere.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'
import { mint_itemid } from './itemid.js'

const [svg_file, ink_png, out_svg, gap = '14', min_area = '20000'] = process.argv.slice(2)
const [W, H] = execFileSync('magick', ['identify', '-format', '%w %h', ink_png]).toString().split(' ').map(Number)
const n = W * H
const raw = (args = []) =>
  execFileSync('magick', [ink_png, ...args, '-colorspace', 'gray', '-depth', '8', 'gray:-'], { maxBuffer: 1 << 28 })
const ink = raw()
const grown = raw(['-morphology', 'Dilate', `Disk:${gap}`])
const label = new Int32Array(n),
  sizes = [0]
for (let s = 0; s < n; s++) {
  if (!grown[s] || label[s]) continue
  const id = sizes.length,
    stack = [s]
  label[s] = id
  let size = 0
  while (stack.length) {
    const k = stack.pop(),
      x = k % W,
      y = (k - x) / W
    size++
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx,
          ny = y + dy,
          j = ny * W + nx
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || !grown[j] || label[j]) continue
        label[j] = id
        stack.push(j)
      }
  }
  sizes.push(size)
}
const keep = sizes
  .map((s, i) => [i, s])
  .filter(([i, s]) => i && s >= +min_area)
  .sort((a, b) => b[1] - a[1])
const masks = keep.map(([id]) => {
  const m = Buffer.alloc(n)
  for (let k = 0; k < n; k++) m[k] = ink[k] && label[k] === id ? 255 : 0
  return execFileSync('magick', ['-size', `${W}x${H}`, '-depth', '8', 'gray:-', 'png:-'], {
    input: m,
    maxBuffer: 1 << 28
  }).toString('base64')
})
const src = readFileSync(svg_file, 'utf8')
const open = src.match(/<svg[^>]*>/)[0]
const [, , vw, vh] = open
  .match(/viewBox="([^"]+)"/)[1]
  .split(/[\s,]+/)
  .map(Number)
const body = src.slice(src.indexOf(open) + open.length, src.lastIndexOf('</svg>'))
const art = `art-${basename(svg_file, '.svg')}`
const defs = masks
  .map(
    (b, i) =>
      `<mask id="${art}-part-${i + 1}" maskUnits="userSpaceOnUse" x="0" y="0" width="${vw}" height="${vh}"><image href="data:image/png;base64,${b}" width="${vw}" height="${vh}" preserveAspectRatio="none"/></mask>`
  )
  .join('')
const parts = masks
  .map((_, i) => `<g itemprop="part" data-part="${i + 1}" mask="url(#${art}-part-${i + 1})"><use href="#${art}"/></g>`)
  .join('')
writeFileSync(out_svg, mint_itemid(`${open}<defs>${defs}<g id="${art}">${body}</g></defs>${parts}</svg>`))
console.log('parts', keep.length)
