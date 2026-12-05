/**
 * 3 name. YOLO-World names each mask; unsure ones become ask-*.png for a person.
 *   node name.js chrome.png masks.npy names.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { find_words, opencv, read_npy, read_rgb, write_raw } from './lib.js'

const [src, masks_file, out] = process.argv.slice(2)
const WORDS = [
  'tree',
  'sky',
  'skyscraper',
  'glass building',
  'building',
  'car',
  'pickup truck',
  'SUV',
  'street light pole',
  'street sign',
  'dumpster',
  'electric scooter',
  'person',
  'sidewalk',
  'road',
  'window',
  'shrub'
]
const PLAIN = { 'trash bin': 'dumpster' }
const plain = name => PLAIN[name] ?? name

const { shape, data } = read_npy(masks_file)
const [count, h, w] = shape
const size = h * w
const masks = Array.from({ length: count }, (_, i) => data.subarray(i * size, (i + 1) * size))
const boxed = JSON.parse(readFileSync(masks_file.replace('.npy', '-boxes.json'), 'utf8'))
const found = (await find_words(src, WORDS, 0.05))
  .map(([, word, box]) => [word, box])
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1].reduce((d, v, i) => d || v - b[1][i], 0)))

const bounds = mask => {
  let X0 = Infinity,
    Y0 = Infinity,
    X1 = -1,
    Y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) {
        if (x < X0) X0 = x
        if (x > X1) X1 = x
        if (y < Y0) Y0 = y
        if (y > Y1) Y1 = y
      }
  return [X0, Y0, X1, Y1]
}
const area = mask => mask.reduce((s, v) => s + v, 0)

const name_of = mask => {
  const [X0, Y0, X1, Y1] = bounds(mask)
  let best = '?',
    score = 0.3
  for (const [name, [x0, y0, x1, y1]] of found) {
    const iw = Math.max(0, Math.min(X1, x1) - Math.max(X0, x0))
    const ih = Math.max(0, Math.min(Y1, y1) - Math.max(Y0, y0))
    const union = (X1 - X0) * (Y1 - Y0) + (x1 - x0) * (y1 - y0) - iw * ih
    if (union && (iw * ih) / union > score) {
      best = name
      score = (iw * ih) / union
    }
  }
  return best
}

const image = await read_rgb(src)
const cv = await opencv()
const ASK_MIN = 1500
const MARGIN = 40
const names = []
for (const [i, mask] of masks.entries()) {
  let name = boxed[i] ? plain(boxed[i]) : name_of(mask)
  const owners = masks.filter((_, j) => boxed[j] && plain(boxed[j]) === name)
  if (!boxed[i] && owners.length) {
    const most = Math.max(...owners.map(o => mask.reduce((s, v, k) => s + (v & o[k]), 0)))
    if (most < 0.5 * area(mask)) name = '?'
  }
  const px = area(mask)
  names.push({ mask: i, name, by: boxed[i] ? 'box' : name !== '?' ? 'yolo-world' : null, px })
  if (name !== '?' || px < ASK_MIN) continue
  const [mx0, my0, mx1, my1] = bounds(mask)
  const x0 = Math.max(0, mx0 - MARGIN),
    y0 = Math.max(0, my0 - MARGIN)
  const x1 = Math.min(w, mx1 + MARGIN),
    y1 = Math.min(h, my1 + MARGIN)
  const view = cv.matFromArray(h, w, cv.CV_8UC3, image.data)
  const m = cv.matFromArray(h, w, cv.CV_8UC1, mask)
  const edges = new cv.MatVector()
  const hierarchy = new cv.Mat()
  cv.findContours(m, edges, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
  cv.drawContours(view, edges, -1, new cv.Scalar(255, 0, 255), 2)
  const crop = view.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0))
  const s = Math.max(448 / Math.min(crop.rows, crop.cols), 1)
  const big = new cv.Mat()
  cv.resize(crop, big, new cv.Size(Math.trunc(crop.cols * s), Math.trunc(crop.rows * s)), 0, 0, cv.INTER_NEAREST)
  await write_raw(`ask-${i}.png`, big.data, big.cols, big.rows, 3)
  for (const mat of [view, m, edges, hierarchy, crop, big]) mat.delete()
}
writeFileSync(out, JSON.stringify(names, null, 1))
const ask = names.filter(n => n.name === '?' && n.px >= ASK_MIN).map(n => n.mask)
console.log('named', names.filter(n => n.name !== '?').length, 'of', names.length, 'ask', `[${ask.join(', ')}]`)
