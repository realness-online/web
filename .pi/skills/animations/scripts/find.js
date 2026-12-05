/**
 * 2 mask. SAM finds every object as a mask, one per object.
 *   node find.js chrome.png masks.npy [person-boxes.json]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { find_words, segmenter, write_npy } from './lib.js'

const [src, out, extra] = process.argv.slice(2)
const THINGS = [
  'car',
  'pickup truck',
  'SUV',
  'electric scooter',
  'trash bin',
  'street light pole',
  'street sign',
  'person'
]
const SCENE = [
  'tree',
  'tree trunk',
  'sky',
  'skyscraper',
  'building',
  'car',
  'pickup truck',
  'SUV',
  'street light pole',
  'sidewalk',
  'road',
  'shrub'
]
const GRIDS = [
  [8, 10],
  [10, 12],
  [12, 15]
]

const sam = await segmenter(src)
const { w, h } = sam
const size = w * h
const found = []
const boxed = []
const sum = m => m.reduce((s, v) => s + v, 0)

const add = (mask, box = null) => {
  const area = sum(mask)
  if (!(area > 300 && area < 0.5 * size)) return
  for (const kept of found) {
    let both = 0,
      either = 0
    for (let i = 0; i < size; i++) {
      both += mask[i] & kept[i]
      either += mask[i] | kept[i]
    }
    if (both / either > 0.7) return
  }
  found.push(mask)
  boxed.push(box)
}

const boxes = (await find_words(src, THINGS, 0.1)).concat(
  (await find_words(src, SCENE, 0.05)).filter(([, word]) => word === 'tree').map(([c, , box]) => [c, 'tree', box])
)
if (extra) for (const [name, box] of JSON.parse(readFileSync(extra, 'utf8'))) boxes.push([1, name, box])

const by_box = (a, b) => b[0] - a[0] || a[2].reduce((d, v, i) => d || v - b[2][i], 0)
for (const [, name, box] of boxes.sort(by_box)) {
  const mask = await sam.box(box)
  if (!mask) continue
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) mask[y * w + x] = 0
  add(mask, name)
}
for (const [gx, gy] of GRIDS) {
  const points = []
  for (let i = 0; i < gx; i++)
    for (let j = 0; j < gy; j++) points.push([Math.trunc((w * (i + 0.5)) / gx), Math.trunc((h * (j + 0.5)) / gy)])
  for (const mask of await sam.points(points)) add(mask)
}

const all = new Uint8Array(found.length * size)
found.forEach((m, i) => all.set(m, i * size))
write_npy(out, [found.length, h, w], all, '|b1')
writeFileSync(out.replace('.npy', '-boxes.json'), JSON.stringify(boxed))
const covered = new Uint8Array(size)
for (const m of found) for (let i = 0; i < size; i++) covered[i] |= m[i]
console.log(
  'masks',
  found.length,
  'from boxes',
  boxed.filter(b => b !== null).length,
  `covered ${((sum(covered) / size) * 100).toFixed(1)}%`
)
