/**
 * 9 hidden. Guesses the hidden part of an object another covers, with SAM. Photos only.
 *   node hidden.js <object>
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { opencv, read_rgb, segmenter, sharp, write_raw } from './lib.js'

const target = process.argv[2]
const scripts = dirname(fileURLToPath(import.meta.url))
const cv = await opencv()
const image = await read_rgb('chrome-2x.png')
const { w: W, h: H } = image
const objects = JSON.parse(readFileSync('labels.json', 'utf8'))
const by_id = Object.fromEntries(objects.map(o => [o.id, o]))
const car = by_id[target]

const gray_file = async file => {
  const { data, info } = await sharp(file).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), w: info.width, h: info.height }
}
const resized = (plane, interpolation) => {
  const src = cv.matFromArray(plane.h, plane.w, cv.CV_8UC1, plane.data)
  const out = new cv.Mat()
  cv.resize(src, out, new cv.Size(W, H), 0, 0, interpolation)
  const data = Uint8Array.from(out.data)
  src.delete()
  out.delete()
  return data
}
const label = resized(await gray_file('labels.png'), cv.INTER_NEAREST)
const depth = resized(await gray_file('labels-depth.png'), cv.INTER_LINEAR)
const seen = Uint8Array.from(label, v => (v === car.mask + 1 ? 1 : 0))

/** numpy's default (linear) percentile. */
const percentile = (values, q) => {
  const sorted = Float64Array.from(values).sort()
  const at = (q / 100) * (sorted.length - 1)
  const lo = Math.floor(at),
    hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}
const coords = (mask, width) => {
  const ys = [],
    xs = []
  mask.forEach((v, k) => {
    if (v) {
      ys.push(Math.floor(k / width))
      xs.push(k % width)
    }
  })
  return { ys, xs }
}
const min = a => a.reduce((m, v) => (v < m ? v : m), Infinity)
const max = a => a.reduce((m, v) => (v > m ? v : m), -Infinity)
const floordiv = (a, b) => Math.floor(a / b)

const { ys, xs } = coords(seen, W)
const w = max(xs) - min(xs),
  h = max(ys) - min(ys)
const x0 = Math.max(0, min(xs) - floordiv(w, 3)),
  y0 = Math.max(0, min(ys) - floordiv(h, 2))
const x1 = Math.min(W, max(xs) + floordiv(w, 3)),
  y1 = Math.min(H, max(ys) + floordiv(h, 3))
const cw_ = x1 - x0,
  ch_ = y1 - y0
const crop_of = (plane, channels) => {
  const out = new Uint8Array(cw_ * ch_ * channels)
  for (let y = 0; y < ch_; y++)
    out.set(plane.subarray(((y + y0) * W + x0) * channels, ((y + y0) * W + x1) * channels), y * cw_ * channels)
  return out
}
const crop = crop_of(image.data, 3)
const seen_crop = crop_of(seen, 1)
await write_raw(`${target}-crop.png`, crop, cw_, ch_, 3)
await write_raw(`${target}-depth.png`, crop_of(depth, 1), cw_, ch_, 1)

const dilate = (mask, width, height, k) => {
  const src = cv.matFromArray(height, width, cv.CV_8UC1, mask)
  const out = new cv.Mat()
  const kernel = cv.Mat.ones(k, k, cv.CV_8U)
  cv.dilate(src, out, kernel)
  const data = Uint8Array.from(out.data)
  for (const m of [src, out, kernel]) m.delete()
  return data
}
const grown = dilate(seen, W, H, 31)
const ring = Uint8Array.from(grown, (v, k) => (v && !seen[k] ? 1 : 0))
const in_front = JSON.parse(readFileSync('labels-order.json', 'utf8'))
const THIN = new Set(['tree', 'street light pole', 'street sign', 'electric scooter'])
const occluders = []
for (const o of objects) {
  if (
    o.id === target ||
    ['?', 'shadow', 'rest'].includes(o.name) ||
    !in_front.some(([a, b]) => a === o.id && b === target)
  )
    continue
  let touch = 0
  for (let k = 0; k < ring.length; k++) if (ring[k] && label[k] === o.mask + 1) touch++
  if (touch > 100) {
    occluders.push(o)
    const mine = Uint8Array.from(label, v => (v === o.mask + 1 ? 255 : 0))
    await write_raw(`${target}-occluder-${o.id}.png`, crop_of(mine, 1), cw_, ch_, 1)
  }
}

const cam = JSON.parse(readFileSync('horizon.json', 'utf8'))
const f = cam.focal_px,
  [cw, ch] = cam.size
const pitch = (cam.pitch_deg * Math.PI) / 180,
  roll = (cam.roll_deg * Math.PI) / 180
const project = (X, Z) => {
  const yc = 1.4 * Math.cos(pitch) + Z * Math.sin(pitch)
  const zc = -1.4 * Math.sin(pitch) + Z * Math.cos(pitch)
  const x = (f * X) / zc,
    y = (f * yc) / zc
  return [cw / 2 + x * Math.cos(roll) - y * Math.sin(roll), ch / 2 + x * Math.sin(roll) + y * Math.cos(roll)]
}
const s = W / cw
const at = (X, Z) => {
  const [px, py] = project(X, Z)
  return [Math.trunc(px * s - x0), Math.trunc(py * s - y0)]
}
const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1))
const grid = cv.matFromArray(ch_, cw_, cv.CV_8UC3, crop)
const ORANGE = new cv.Scalar(255, 200, 60)
const polyline = pts => {
  const vec = new cv.MatVector()
  const mat = cv.matFromArray(pts.length, 1, cv.CV_32SC2, pts.flat())
  vec.push_back(mat)
  cv.polylines(grid, vec, false, ORANGE, 2)
  mat.delete()
  vec.delete()
}
for (let X = -12; X <= 12; X++) polyline(linspace(3, 80, 60).map(Z => at(X, Z)))
for (const Z of [3, 4, 5, 6, 8, 10, 13, 17, 22, 30, 40, 60]) polyline(linspace(-12, 12, 40).map(X => at(X, Z)))
cv.line(grid, new cv.Point(...at(-1e4, 1e6)), new cv.Point(...at(1e4, 1e6)), new cv.Scalar(255, 120, 255), 3)
await write_raw(`${target}-grid.png`, grid.data, cw_, ch_, 3)
grid.delete()

const hide = occluders.map(o => (o.name === 'tree' ? 'the tree trunk' : o.name)).join(', ') || 'anything in front of it'
const way = JSON.parse(readFileSync('person-ways.json', 'utf8'))[target]
const [front_side, back_side] = way > 0 ? ['right', 'left'] : ['left', 'right']
const facing =
  way === 'away'
    ? 'faces away from the camera: its rear, with the tail lights, faces the camera. Keep it facing away. '
    : `faces ${front_side}: its front is on the ${front_side} and its rear, with the tail lights, is on the ${back_side}. Keep it facing ${front_side}. `
const prompt =
  `Edit the first image. Remove ${hide} in front of the ${car.name}. Paint the hidden parts of the ${car.name} they covered. ` +
  'The second image is a depth map of the first: white is near, black is far. ' +
  "The third image is the first with the camera's ground plane drawn as an orange grid, and the horizon in pink. " +
  `The camera is tilted up ${cam.pitch_deg.toFixed(0)} degrees. The vehicle's tires must rest on that grid, and its roof line and sill line must slant toward the grid's vanishing point. Never draw the grid or the horizon. ` +
  `The ${car.name} ${facing}` +
  'A hidden part continues the body that shows next to it: behind a cab comes the bed or the rear, ending at the tailgate or rear bumper with tail lights; a vehicle has one front and one back. ' +
  'The vehicle must keep the exact size, position, angle, make and model it has in the first image; its visible parts must not move. ' +
  'Keep everything else the same, in the same flat painted poster style with hard-edged color shapes. Same framing and size.'

const gray_of = rgb => {
  const src = cv.matFromArray(ch_, cw_, cv.CV_8UC3, rgb)
  const g = new cv.Mat(),
    out = new cv.Mat()
  cv.cvtColor(src, g, cv.COLOR_RGB2GRAY)
  g.convertTo(out, cv.CV_32F)
  src.delete()
  g.delete()
  return out
}
const gray = gray_of(crop)
const seen_mat = cv.matFromArray(ch_, cw_, cv.CV_8UC1, seen_crop)
const occluder_masks = {}
for (const o of occluders)
  occluder_masks[o.id] = Uint8Array.from((await gray_file(`${target}-occluder-${o.id}.png`)).data, v =>
    v > 127 ? 1 : 0
  )
const diff_of = aligned =>
  Float64Array.from(
    { length: cw_ * ch_ },
    (_, k) =>
      (Math.abs(crop[k * 3] - aligned[k * 3]) +
        Math.abs(crop[k * 3 + 1] - aligned[k * 3 + 1]) +
        Math.abs(crop[k * 3 + 2] - aligned[k * 3 + 2])) /
      3
  )
const mean_at = (values, mask) => {
  let sum = 0,
    n = 0
  mask.forEach((m, k) => {
    if (m) {
      sum += values[k]
      n++
    }
  })
  return sum / n
}

for (let attempt = 1; attempt < 7; attempt++) {
  execFileSync(
    'node',
    [
      join(scripts, 'street-paint.js'),
      `${target}-crop.png`,
      prompt,
      `${target}-guess.png`,
      `${target}-depth.png`,
      `${target}-grid.png`
    ],
    { stdio: 'inherit' }
  )
  const raw_guess = await read_rgb(`${target}-guess.png`)
  const guess_src = cv.matFromArray(raw_guess.h, raw_guess.w, cv.CV_8UC3, raw_guess.data)
  const guess = new cv.Mat()
  cv.resize(guess_src, guess, new cv.Size(cw_, ch_), 0, 0, cv.INTER_LINEAR)
  guess_src.delete()
  const warp = cv.Mat.eye(2, 3, cv.CV_32F)
  const guess_gray = gray_of(guess.data)
  try {
    cv.findTransformECC(
      gray,
      guess_gray,
      warp,
      cv.MOTION_AFFINE,
      new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_COUNT, 400, 1e-6),
      seen_mat,
      5
    )
  } catch {
    console.log(`try ${attempt}: could not line up`)
    guess.delete()
    guess_gray.delete()
    continue
  }
  guess_gray.delete()
  const wd = warp.data32F
  const sx = Math.hypot(wd[0], wd[3]),
    sy = Math.hypot(wd[1], wd[4])
  const aligned_mat = new cv.Mat()
  cv.warpAffine(
    guess,
    aligned_mat,
    warp,
    new cv.Size(cw_, ch_),
    cv.INTER_LINEAR + cv.WARP_INVERSE_MAP,
    cv.BORDER_REPLICATE
  )
  let aligned = Uint8Array.from(aligned_mat.data)
  aligned_mat.delete()
  guess.delete()
  await write_raw(`${target}-aligned.png`, aligned, cw_, ch_, 3)

  const { ys: seen_y, xs: seen_x } = coords(seen_crop, cw_)
  const top = min(seen_y),
    bottom = max(seen_y)
  const margin = floordiv(bottom - top, 6)
  const reach = Uint8Array.from(seen_crop)
  for (const o of occluders) {
    const m = occluder_masks[o.id]
    for (let y = Math.max(0, top - margin); y < Math.min(ch_, bottom + margin); y++)
      for (let x = 0; x < cw_; x++) reach[y * cw_ + x] |= m[y * cw_ + x]
  }
  const { ys: ry, xs: rx } = coords(reach, cw_)
  const pad = floordiv(max(seen_x) - min(seen_x), 8)
  const box = [
    Math.trunc(Math.max(0, min(rx) - pad)),
    Math.trunc(Math.max(0, top - margin)),
    Math.trunc(Math.min(cw_ - 1, max(rx) + pad)),
    Math.trunc(Math.min(ch_ - 1, bottom + margin))
  ]
  const body = [Math.trunc(percentile(seen_x, 50)), Math.trunc(percentile(seen_y, 40))]
  const below = Math.min(ch_ - 1, bottom + 12)
  const floor = [15, 50, 85].map(q => [Math.trunc(percentile(seen_x, q)), below])
  const sam = await segmenter(`${target}-aligned.png`)
  const cut = (await sam.box_points(box, [body, ...floor], [1, 0, 0, 0])) ?? new Uint8Array(cw_ * ch_)
  cut.fill(0, (bottom + 1) * cw_)
  const reach_grown = dilate(reach, cw_, ch_, 9)
  for (let k = 0; k < cut.length; k++) cut[k] = (cut[k] | seen_crop[k]) & (reach_grown[k] > 0 ? 1 : 0)
  let diff = diff_of(aligned)
  const changes = []
  for (const o of occluders) {
    const under = Uint8Array.from(occluder_masks[o.id], (v, k) => v & cut[k] & (seen_crop[k] ? 0 : 1))
    if (under.reduce((a, b) => a + b, 0) <= 200) continue
    if (mean_at(diff, under) <= 20 && THIN.has(o.name)) {
      const strip = dilate(under, cw_, ch_, 5)
      const src = cv.matFromArray(ch_, cw_, cv.CV_8UC3, aligned)
      const mask = cv.matFromArray(ch_, cw_, cv.CV_8UC1, strip)
      const out = new cv.Mat()
      cv.inpaint(src, mask, out, 7, cv.INPAINT_TELEA)
      aligned = Uint8Array.from(out.data)
      for (const m of [src, mask, out]) m.delete()
      await write_raw(`${target}-aligned.png`, aligned, cw_, ch_, 3)
      diff = diff_of(aligned)
    }
    changes.push(mean_at(diff, under))
  }
  const least = changes.length ? min(changes) : 99
  const seen_px = seen_crop.reduce((a, b) => a + b, 0)
  const added = cut.reduce((a, v, k) => a + (v && !seen_crop[k] ? 1 : 0), 0) / seen_px
  const kept_view = mean_at(diff, seen_crop)
  const room_x = Math.max(0.03, 3 / (max(seen_x) - min(seen_x)))
  const room_y = Math.max(0.03, 3 / (max(seen_y) - min(seen_y)))
  const ok =
    Math.abs(sx - 1) < room_x &&
    Math.abs(sy - 1) < room_y &&
    least > 20 &&
    (added > 0.05 || !occluders.length) &&
    kept_view < 25
  console.log(
    `try ${attempt}: scale ${sx.toFixed(3)} x ${sy.toFixed(3)}, occluder change ${least.toFixed(0)}, added ${added.toFixed(2)}, visible change ${kept_view.toFixed(0)}, ${ok ? 'kept' : 'rejected'}`
  )
  if (ok) {
    const rgba = new Uint8Array(cw_ * ch_ * 4)
    for (let k = 0; k < cw_ * ch_; k++) {
      rgba.set(aligned.subarray(k * 3, k * 3 + 3), k * 4)
      rgba[k * 4 + 3] = cut[k] ? 255 : 0
    }
    await write_raw(`${target}-whole.png`, rgba, cw_, ch_, 4)
    const view = new Uint8Array(ch_ * cw_ * 2 * 3)
    for (let y = 0; y < ch_; y++)
      for (let x = 0; x < cw_; x++)
        for (let c = 0; c < 3; c++) {
          const k = y * cw_ + x
          view[(y * cw_ * 2 + x) * 3 + c] = crop[k * 3 + c]
          view[(y * cw_ * 2 + cw_ + x) * 3 + c] = cut[k] ? aligned[k * 3 + c] : crop[k * 3 + c]
        }
    await write_raw(`${target}-view.png`, view, cw_ * 2, ch_, 3)
    const r3 = v => Math.round(v * 1000) / 1000
    writeFileSync(
      `${target}-whole.json`,
      JSON.stringify({ crop: [x0, y0, x1, y1], occluders: occluders.map(o => o.id), scale: [r3(sx), r3(sy)] })
    )
    break
  }
}
