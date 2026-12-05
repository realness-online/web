/**
 * 4 label. Builds the label map: which pixel belongs to which object, nearest first by depth.
 *   node labels.js chrome.png masks.npy names.json jev.json labels
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { depth_of, read_npy, write_raw } from './lib.js'

const [src, masks_file, names_file, jev_file, out] = process.argv.slice(2)
const { shape, data } = read_npy(masks_file)
const [count, h, w] = shape
const size = h * w
const masks = Array.from({ length: count }, (_, i) => data.subarray(i * size, (i + 1) * size))
const names = JSON.parse(readFileSync(names_file, 'utf8'))
for (const answer of JSON.parse(readFileSync(jev_file, 'utf8')))
  if ((answer.p ?? 0) >= 75) Object.assign(names[answer.mask], { name: answer.name, by: 'jev' })

/** numpy's default (linear) percentile. @param {ArrayLike<number>} values @param {number} q */
const percentile = (values, q) => {
  const sorted = Float64Array.from(values).sort()
  const at = (q / 100) * (sorted.length - 1)
  const lo = Math.floor(at),
    hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}

const { picture } = await depth_of(src)
await write_raw(`${out}-depth.png`, picture, w, h, 1)
const [lo, hi] = [percentile(picture, 33), percentile(picture, 66)]
await write_raw(
  `${out}-bands.png`,
  Uint8Array.from(picture, d => (d >= hi ? 3 : d >= lo ? 2 : 1)),
  w,
  h,
  1
)

const round1 = v => Math.round(v * 10) / 10
const area = mask => mask.reduce((s, v) => s + v, 0)
let objects = masks.map((mask, i) => {
  const rows = []
  for (let k = 0; k < size; k++) if (mask[k]) rows.push(Math.floor(k / w))
  const cut = percentile(rows, 85)
  const low = []
  for (let k = 0; k < size; k++) if (mask[k] && Math.floor(k / w) >= cut) low.push(picture[k])
  const near = percentile(low, 50)
  const band = near >= hi ? 'foreground' : near >= lo ? 'midground' : 'background'
  const o = { mask: i, name: names[i].name, by: names[i].by, band, near: round1(near) }
  if ((names[i].caster ?? null) !== null || names[i].by === 'shadow') o.caster = names[i].caster ?? null
  return o
})

const RANK = { null: 0, shadow: 0.5, 'yolo-world': 1, jev: 1, box: 2 }
for (const o of objects) {
  o.owner = o.mask
  const mask = masks[o.mask]
  for (const b of objects) {
    if (b.by !== 'box' || b.name !== o.name || o.by === 'box') continue
    const other = masks[b.mask]
    let both = 0
    for (let k = 0; k < size; k++) both += mask[k] & other[k]
    if (both > 0.5 * area(mask)) o.owner = b.mask
  }
}
const px = objects.map(o => area(masks[o.mask]))
const order = [...objects].sort((a, b) => RANK[a.by] - RANK[b.by] || a.near - b.near || px[b.mask] - px[a.mask])
const label = new Uint8Array(size)
for (const o of order) {
  const mask = masks[o.mask]
  for (let k = 0; k < size; k++) if (mask[k]) label[k] = o.owner + 1
}
const everything = [...objects]
objects = objects.filter(o => o.owner === o.mask)
const counts = {}
for (const o of objects) {
  o.px = label.reduce((s, v) => s + (v === o.mask + 1 ? 1 : 0), 0)
  if (o.name !== '?') counts[o.name] = (counts[o.name] ?? 0) + 1
}
const seen = {}
for (const o of objects) {
  if (o.name === '?' || counts[o.name] === 1) o.id = o.name !== '?' ? o.name.replaceAll(' ', '-') : `unnamed-${o.mask}`
  else {
    seen[o.name] = (seen[o.name] ?? 0) + 1
    o.id = `${o.name.replaceAll(' ', '-')}-${seen[o.name]}`
  }
}
writeFileSync(
  `${out}-parts.json`,
  JSON.stringify(everything.map(o => ({ mask: o.mask, owner: o.owner, named: o.name !== '?' })))
)
await write_raw(`${out}.png`, label, w, h, 1)
writeFileSync(`${out}.json`, JSON.stringify(objects, null, 1))
const ask = objects.filter(o => o.name === '?' && o.px >= 1500).map(o => o.mask)
console.log(
  'objects',
  objects.filter(o => o.name !== '?' && o.px > 0).length,
  'unnamed',
  objects.length - Object.keys(counts).length,
  'ask a person',
  `[${ask.join(', ')}]`
)
