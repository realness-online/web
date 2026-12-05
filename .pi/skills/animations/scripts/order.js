/**
 * 7 sort. Sorts objects back to front from depth and overlap.
 *   node order.js masks.npy labels
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { opencv, read_npy, sharp, write_raw } from './lib.js'

const [masks_file, labels] = process.argv.slice(2)
const cv = await opencv()
const { shape, data } = read_npy(masks_file)
const [count, h, w] = shape
const size = h * w
const masks = Array.from({ length: count }, (_, i) => data.subarray(i * size, (i + 1) * size))
const objects = JSON.parse(readFileSync(`${labels}.json`, 'utf8'))
const parts = JSON.parse(readFileSync(`${labels}-parts.json`, 'utf8'))
const gray = async file => new Uint8Array(await sharp(file).toColourspace('b-w').raw().toBuffer())
let label = await gray(`${labels}.png`)
const depth = await gray(`${labels}-depth.png`)
const STANDING = new Set([
  'tree',
  'pickup truck',
  'SUV',
  'car',
  'electric scooter',
  'dumpster',
  'street light pole',
  'street sign',
  'person'
])

/** numpy's default (linear) percentile. */
const percentile = (values, q) => {
  const sorted = Float64Array.from(values).sort()
  const at = (q / 100) * (sorted.length - 1)
  const lo = Math.floor(at),
    hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}
const count_of = mask => mask.reduce((s, v) => s + v, 0)
const mat_of = mask => cv.matFromArray(h, w, cv.CV_8UC1, mask)

const hull = mask => {
  const points = []
  for (let k = 0; k < size; k++) if (mask[k]) points.push(k % w, Math.floor(k / w))
  const filled = cv.Mat.zeros(h, w, cv.CV_8UC1)
  const cloud = cv.matFromArray(points.length / 2, 1, cv.CV_32SC2, points)
  const outline = new cv.Mat()
  cv.convexHull(cloud, outline, false, true)
  cv.fillConvexPoly(filled, outline, new cv.Scalar(1))
  const out = Uint8Array.from(filled.data)
  for (const m of [filled, cloud, outline]) m.delete()
  return out
}
const raw = o => {
  const union = new Uint8Array(size)
  for (const p of parts) if (p.owner === o.mask) for (let k = 0; k < size; k++) union[k] |= masks[p.mask][k]
  return union
}
const kernel = cv.Mat.ones(7, 7, cv.CV_8U)
const dilate = mask => {
  const src = mat_of(mask),
    out = new cv.Mat()
  cv.dilate(src, out, kernel)
  const result = Uint8Array.from(out.data)
  src.delete()
  out.delete()
  return result
}

const named = objects.filter(o => o.name !== '?' && o.name !== 'shadow' && o.px > 0)
const area = Object.fromEntries(named.map(o => [o.id, Uint8Array.from(label, v => (v === o.mask + 1 ? 1 : 0))]))
const base = {}
for (const o of named) {
  const ys = [],
    xs = []
  area[o.id].forEach((v, k) => {
    if (v) {
      ys.push(Math.floor(k / w))
      xs.push(k % w)
    }
  })
  base[o.id] = [percentile(ys, 99), Math.min(...xs), Math.max(...xs)]
}
const hulls = Object.fromEntries(named.map(o => [o.id, hull(raw(o))]))

const front = new Map()
const why = {}
for (const [i, a] of named.entries()) {
  for (const b of named.slice(i + 1)) {
    const A = area[a.id],
      B = area[b.id]
    const grown_b = dilate(B),
      grown_a = dilate(A)
    const edge_a = A.map((v, k) => v & grown_b[k])
    const edge_b = B.map((v, k) => v & grown_a[k])
    if (count_of(edge_a) < 50) continue
    let verdict = null
    const [ya, a0, a1] = base[a.id],
      [yb, b0, b1] = base[b.id]
    if (STANDING.has(a.name) && STANDING.has(b.name) && Math.min(a1, b1) > Math.max(a0, b0) && Math.abs(ya - yb) >= 8)
      verdict = ya > yb ? ['ground', a, b] : ['ground', b, a]
    if (!verdict) {
      const median = edge =>
        percentile(
          depth.filter((_, k) => edge[k]),
          50
        )
      const gap = median(edge_a) - median(edge_b)
      if (Math.abs(gap) >= 10) verdict = gap > 0 ? ['depth', a, b] : ['depth', b, a]
    }
    if (!verdict) {
      const a_cuts_b = count_of(A.map((v, k) => v & hulls[b.id][k])) / count_of(A)
      const b_cuts_a = count_of(B.map((v, k) => v & hulls[a.id][k])) / count_of(B)
      if (Math.abs(a_cuts_b - b_cuts_a) >= 0.2) verdict = a_cuts_b > b_cuts_a ? ['cut', a, b] : ['cut', b, a]
    }
    if (verdict) {
      const [cue, near, far] = verdict
      front.set(`${near.id}\u0000${far.id}`, [near.id, far.id])
      why[`${near.id} > ${far.id}`] = cue
    }
  }
}

if (existsSync('person-order.json'))
  for (const [a, b] of JSON.parse(readFileSync('person-order.json', 'utf8'))) {
    if (front.delete(`${b}\u0000${a}`)) delete why[`${b} > ${a}`]
    front.set(`${a}\u0000${b}`, [a, b])
    why[`${a} > ${b}`] = 'person'
  }

const BANDS = ['background', 'midground', 'foreground']
const by_id = Object.fromEntries(objects.map(o => [o.id, o]))
const pairs = [...front.values()].sort((p, q) =>
  p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0
)
for (let pass = 0; pass < objects.length; pass++)
  for (const [a, b] of pairs) {
    if (BANDS.indexOf(by_id[a].band) < BANDS.indexOf(by_id[b].band)) by_id[a].band = by_id[b].band
    if (by_id[a].near <= by_id[b].near) by_id[a].near = by_id[b].near + 0.5
  }
const owner = Object.fromEntries(objects.map(o => [o.mask, o]))
label = new Uint8Array(size)
const layered = [...parts].sort(
  (p, q) => Number(p.named) - Number(q.named) || owner[p.owner].near - owner[q.owner].near
)
for (const p of layered) for (let k = 0; k < size; k++) if (masks[p.mask][k]) label[k] = p.owner + 1
for (const o of objects) o.px = label.reduce((s, v) => s + (v === o.mask + 1 ? 1 : 0), 0)
await write_raw(`${labels}.png`, label, w, h, 1)
writeFileSync(`${labels}.json`, JSON.stringify(objects, null, 1))
writeFileSync(`${labels}-order.json`, JSON.stringify(pairs))
writeFileSync(`${labels}-order-why.json`, JSON.stringify(why, null, 1))
const counts = {}
for (const cue of Object.values(why)) counts[cue] = (counts[cue] ?? 0) + 1
console.log('front-of pairs', front.size, JSON.stringify(counts))
