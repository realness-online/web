/**
 * 6 shadows. Finds each object's cast shadow and the light direction.
 *   node shadows.js chrome.png masks.npy names.json labels ground_top shadow-boxes.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { opencv, read_npy, read_rgb, sharp, write_npy } from './lib.js'

const [src, masks_file, names_file, labels_file, ground_top, boxes_file] = process.argv.slice(2)
const cv = await opencv()
const image = await read_rgb(src)
const { w, h } = image
const size = w * h
const rgb = cv.matFromArray(h, w, cv.CV_8UC3, image.data)
const lab = new cv.Mat()
cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab)
const tone = new Float64Array(size)
for (let k = 0; k < size; k++) tone[k] = lab.data[k * 3]
rgb.delete()
lab.delete()

const { shape, data } = read_npy(masks_file)
let names = JSON.parse(readFileSync(names_file, 'utf8')).filter(n => n.by !== 'shadow')
const masks = Array.from({ length: Math.min(shape[0], names.length) }, (_, i) =>
  data.subarray(i * size, (i + 1) * size)
)
const objects = JSON.parse(readFileSync(`${labels_file}.json`, 'utf8'))
const label = new Uint8Array(await sharp(`${labels_file}.png`).toColourspace('b-w').raw().toBuffer())
const named = new Set(objects.filter(o => o.name !== '?' && o.name !== 'shadow').map(o => o.mask + 1))

/** numpy's default (linear) percentile. */
const percentile = (values, q) => {
  const sorted = Float64Array.from(values).sort()
  const at = (q / 100) * (sorted.length - 1)
  const lo = Math.floor(at),
    hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}
const mean = values => values.reduce((s, v) => s + v, 0) / values.length

const top = Number(ground_top) * h
const ground = Uint8Array.from(label, (v, k) => (!named.has(v) && Math.floor(k / w) > top ? 1 : 0))
const lit = percentile(
  tone.filter((_, k) => ground[k]),
  80
)
const rough = cv.matFromArray(
  h,
  w,
  cv.CV_8UC1,
  Uint8Array.from(ground, (g, k) => (g && tone[k] < 0.6 * lit ? 1 : 0))
)
const opened = new cv.Mat()
cv.morphologyEx(rough, opened, cv.MORPH_OPEN, cv.Mat.ones(3, 3, cv.CV_8U))
const dark = Uint8Array.from(opened.data)
rough.delete()
opened.delete()

const by_id = Object.fromEntries(objects.map(o => [o.id, o]))
const directions = []
let found = 0
for (const box of JSON.parse(readFileSync(boxes_file, 'utf8'))) {
  const [by0, bx0, by1, bx1] = box.box_2d
  const x0 = Math.trunc((bx0 * w) / 1000),
    x1 = Math.trunc((bx1 * w) / 1000)
  const y0 = Math.trunc((by0 * h) / 1000),
    y1 = Math.trunc((by1 * h) / 1000)
  if ((x1 - x0) * (y1 - y0) > 0.15 * w * h) continue
  const shadow = new Uint8Array(size)
  for (let y = Math.max(y0, 0); y < Math.min(y1, h); y++)
    for (let x = Math.max(x0, 0); x < Math.min(x1, w); x++) shadow[y * w + x] = dark[y * w + x] > 0 ? 1 : 0
  const px = shadow.reduce((s, v) => s + v, 0)
  if (px < 100) continue
  const caster = by_id[box.caster]
  masks.push(shadow)
  names.push({ mask: names.length, name: 'shadow', by: 'shadow', caster: caster ? caster.id : null, px })
  found++
  if (caster) {
    const ys = [],
      xs = []
    masks[caster.mask].forEach((v, k) => {
      if (v) {
        ys.push(Math.floor(k / w))
        xs.push(k % w)
      }
    })
    const cut = percentile(ys, 90)
    const bx = xs.filter((_, i) => ys[i] > cut),
      by = ys.filter(y => y > cut)
    const sy = [],
      sx = []
    shadow.forEach((v, k) => {
      if (v) {
        sy.push(Math.floor(k / w))
        sx.push(k % w)
      }
    })
    directions.push([mean(sx) - mean(bx), mean(sy) - mean(by)])
  }
}

const all = new Uint8Array(masks.length * size)
masks.forEach((m, i) => all.set(m, i * size))
write_npy(masks_file, [masks.length, h, w], all, '|b1')
writeFileSync(names_file, JSON.stringify(names, null, 1))
let light = null
if (directions.length) {
  const dx = mean(directions.map(d => d[0])),
    dy = mean(directions.map(d => d[1]))
  const r2 = v => Math.round(v * 100) / 100
  light = { shadow_falls: [r2(dx / Math.hypot(dx, dy)), r2(dy / Math.hypot(dx, dy))], from: directions.length }
}
writeFileSync('light.json', JSON.stringify(light))
console.log('shadows', found, 'with caster', directions.length, 'light', JSON.stringify(light))
