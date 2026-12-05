/**
 * 9 hidden. Paints the street behind objects that move away. Photos only; uses street-paint.js.
 *   node street.js <object>...
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { find_words, opencv, read_rgb, sharp, write_raw } from './lib.js'

const movers = process.argv.slice(2)
const scripts = dirname(fileURLToPath(import.meta.url))
const cv = await opencv()
const image = await read_rgb('chrome-2x.png')
const { w: W, h: H } = image
const objects = Object.fromEntries(JSON.parse(readFileSync('labels.json', 'utf8')).map(o => [o.id, o]))
const small_label = await sharp('labels.png').toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
const label_mat = cv.matFromArray(
  small_label.info.height,
  small_label.info.width,
  cv.CV_8UC1,
  new Uint8Array(small_label.data)
)
const label_big = new cv.Mat()
cv.resize(label_mat, label_big, new cv.Size(W, H), 0, 0, cv.INTER_NEAREST)
const label = Uint8Array.from(label_big.data)
label_mat.delete()
label_big.delete()

const alpha_of = async file => {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return {
    data: Uint8Array.from({ length: info.width * info.height }, (_, k) => (data[k * 4 + 3] > 0 ? 1 : 0)),
    w: info.width,
    h: info.height
  }
}
const paste = (into, width, part, at_x, at_y, cols, rows) => {
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) if (part[y * cols + x]) into[(y + at_y) * width + x + at_x] = 1
}
const dilate = (mask, width, height, k) => {
  const src = cv.matFromArray(height, width, cv.CV_8UC1, mask)
  const out = new cv.Mat()
  const kernel = cv.Mat.ones(k, k, cv.CV_8U)
  cv.dilate(src, out, kernel)
  const data = Uint8Array.from(out.data, v => (v ? 1 : 0))
  for (const m of [src, out, kernel]) m.delete()
  return data
}
const bounds = (mask, width) => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -1,
    y1 = -1
  mask.forEach((v, k) => {
    if (!v) return
    const x = k % width,
      y = Math.floor(k / width)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  })
  return [x0, y0, x1, y1]
}

let hole = new Uint8Array(W * H)
for (const mover of movers) {
  label.forEach((v, k) => {
    if (v === objects[mover].mask + 1) hole[k] = 1
  })
  const [x0, y0, x1, y1] = JSON.parse(readFileSync(`${mover}-whole.json`, 'utf8')).crop
  const alpha = await alpha_of(`${mover}-whole.png`)
  paste(hole, W, alpha.data, x0, y0, Math.min(alpha.w, x1 - x0), Math.min(alpha.h, y1 - y0))
}
hole = dilate(hole, W, H, 9)
const [hx0, hy0, hx1, hy1] = bounds(hole, W)
const x0 = Math.max(0, hx0 - 40),
  y0 = Math.max(0, hy0 - 80),
  x1 = Math.min(W, hx1 + 40),
  y1 = Math.min(H, hy1 + 40)
const cw = x1 - x0,
  ch = y1 - y0
const crop_of = (plane, channels) => {
  const out = new Uint8Array(cw * ch * channels)
  for (let y = 0; y < ch; y++)
    out.set(plane.subarray(((y + y0) * W + x0) * channels, ((y + y0) * W + x1) * channels), y * cw * channels)
  return out
}
const crop = crop_of(image.data, 3)
await write_raw('street-crop.png', crop, cw, ch, 3)

const gray_of = rgb => {
  const src = cv.matFromArray(ch, cw, cv.CV_8UC3, rgb)
  const g = new cv.Mat(),
    out = new cv.Mat()
  cv.cvtColor(src, g, cv.COLOR_RGB2GRAY)
  g.convertTo(out, cv.CV_32F)
  src.delete()
  g.delete()
  return out
}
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
const VEHICLES = ['car', 'pickup truck', 'SUV', 'van']
let current = Uint8Array.from(crop)
for (const mover of [...movers].sort((a, b) => objects[a].near - objects[b].near)) {
  const area = crop_of(
    Uint8Array.from(label, v => (v === objects[mover].mask + 1 ? 1 : 0)),
    1
  )
  const [wx0, wy0, wx1, wy1] = JSON.parse(readFileSync(`${mover}-whole.json`, 'utf8')).crop
  const alpha = await alpha_of(`${mover}-whole.png`)
  const region_full = new Uint8Array(W * H)
  paste(region_full, W, alpha.data, wx0, wy0, Math.min(alpha.w, wx1 - wx0), Math.min(alpha.h, wy1 - wy0))
  const region = dilate(
    crop_of(region_full, 1).map((v, k) => v | area[k]),
    cw,
    ch,
    9
  )
  const xs = []
  area.forEach((v, k) => v && xs.push(k % cw))
  const mean_x = xs.reduce((a, b) => a + b, 0) / xs.length
  const side = mean_x < cw / 3 ? 'left' : mean_x > (2 * cw) / 3 ? 'right' : 'middle'
  await write_raw('street-current.png', current, cw, ch, 3)
  const prompt =
    `Edit this image. Remove the ${objects[mover].name} on the ${side}. Paint the empty street, curb, sidewalk, ` +
    'and building base that were behind it, continuing the lines and light of the scene. Keep everything else ' +
    'exactly the same, including every other vehicle, the trees, poles, signs, scooters, and the dumpster, in the ' +
    'same flat painted poster style with hard-edged color shapes. Same framing and size.'
  const gray = gray_of(current)
  const outside_mask = cv.matFromArray(
    ch,
    cw,
    cv.CV_8UC1,
    Uint8Array.from(region, v => (v ? 0 : 1))
  )
  let done = false
  for (let attempt = 1; attempt < 7; attempt++) {
    execFileSync('node', [join(scripts, 'street-paint.js'), 'street-current.png', prompt, 'street-guess.png'], {
      stdio: 'inherit'
    })
    const raw_guess = await read_rgb('street-guess.png')
    const guess_src = cv.matFromArray(raw_guess.h, raw_guess.w, cv.CV_8UC3, raw_guess.data)
    const guess = new cv.Mat()
    cv.resize(guess_src, guess, new cv.Size(cw, ch), 0, 0, cv.INTER_LINEAR)
    guess_src.delete()
    const warp = cv.Mat.eye(2, 3, cv.CV_32F)
    const guess_gray = gray_of(guess.data)
    cv.findTransformECC(
      gray,
      guess_gray,
      warp,
      cv.MOTION_AFFINE,
      new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_COUNT, 400, 1e-6),
      outside_mask,
      5
    )
    guess_gray.delete()
    const aligned_mat = new cv.Mat()
    cv.warpAffine(
      guess,
      aligned_mat,
      warp,
      new cv.Size(cw, ch),
      cv.INTER_LINEAR + cv.WARP_INVERSE_MAP,
      cv.BORDER_REPLICATE
    )
    const aligned = Uint8Array.from(aligned_mat.data)
    aligned_mat.delete()
    guess.delete()
    const diff = Float64Array.from(
      { length: cw * ch },
      (_, k) =>
        (Math.abs(current[k * 3] - aligned[k * 3]) +
          Math.abs(current[k * 3 + 1] - aligned[k * 3 + 1]) +
          Math.abs(current[k * 3 + 2] - aligned[k * 3 + 2])) /
        3
    )
    const change = mean_at(diff, area)
    const outside = mean_at(
      diff,
      region.map(v => (v ? 0 : 1))
    )
    const trial = Uint8Array.from(current)
    region.forEach((v, k) => {
      if (v) trial.set(aligned.subarray(k * 3, k * 3 + 3), k * 3)
    })
    await write_raw('street-trial.png', trial, cw, ch, 3)
    const left = (await find_words('street-trial.png', VEHICLES, 0.15, true)).filter(
      ([, , b]) => region[Math.trunc((b[1] + b[3]) / 2) * cw + Math.trunc((b[0] + b[2]) / 2)]
    )
    const ok = change > 25 && outside < 20 && !left.length
    console.log(
      `${mover} try ${attempt}: change ${change.toFixed(0)}, outside ${outside.toFixed(0)}, vehicles left ${left.length}, ${ok ? 'kept' : 'rejected'}`
    )
    if (ok) {
      current = trial
      done = true
      break
    }
  }
  outside_mask.delete()
  gray.delete()
  if (!done) {
    console.error(`${mover}: no clean street`)
    process.exit(1)
  }
}
await write_raw('street-aligned.png', current, cw, ch, 3)
const view = new Uint8Array(ch * cw * 2 * 3)
for (let y = 0; y < ch; y++) {
  view.set(crop.subarray(y * cw * 3, (y + 1) * cw * 3), y * cw * 6)
  view.set(current.subarray(y * cw * 3, (y + 1) * cw * 3), y * cw * 6 + cw * 3)
}
await write_raw('street-view.png', view, cw * 2, ch, 3)
await write_raw(
  'street-hole.png',
  crop_of(hole, 1).map(v => v * 255),
  cw,
  ch,
  1
)
writeFileSync('street.json', JSON.stringify({ crop: [x0, y0, x1, y1] }))
