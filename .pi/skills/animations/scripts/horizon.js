/**
 * 8 camera. GeoCalib finds roll, pitch, and the horizon line; writes horizon.json. Photos only.
 *   node horizon.js
 */
import { writeFileSync } from 'node:fs'
import { model_path, opencv, ort, read_rgb, write_raw } from './lib.js'

const cv = await opencv()

const SHORT = 320
const EDGE = 32

const preprocess = async file => {
  const { data, w: ow, h: oh } = await read_rgb(file)
  const aspect = ow / oh
  const [nh, nw] = aspect < 1 ? [Math.trunc(SHORT / aspect), SHORT] : [SHORT, Math.trunc(SHORT * aspect)]
  const src = cv.matFromArray(oh, ow, cv.CV_8UC3, data)
  const f = new cv.Mat()
  src.convertTo(f, cv.CV_32FC3, 1 / 255)
  const scale = Math.min(nw / ow, nh / oh)
  const resized = new cv.Mat()
  cv.resize(f, resized, new cv.Size(nw, nh), 0, 0, scale <= 0.5 ? cv.INTER_AREA : cv.INTER_LINEAR)
  const th = Math.floor(nh / EDGE) * EDGE,
    tw = Math.floor(nw / EDGE) * EDGE
  const top = -Math.floor((th - nh) / 2),
    left = -Math.floor((tw - nw) / 2)
  const px = resized.data32F
  const image = new Float32Array(3 * th * tw)
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++)
      for (let c = 0; c < 3; c++) image[c * th * tw + y * tw + x] = px[((y + top) * nw + (x + left)) * 3 + c]
  return { image, th, tw, scale_x: nw / ow, scale_y: nh / oh, ow, oh }
}

const UP_SCALE = 1e-2,
  LAT_SCALE = 1e-2
const EPS32 = 1.1920928955078125e-7

const huber = (squared, scale) => {
  const s2 = scale * scale
  const x = squared / s2
  if (x <= 1) return [x * s2, 1]
  const r = Math.sqrt(x + 1e-8)
  return [(2 * r - 1) * s2, Math.max(EPS32, 1 / r)]
}

const geometry = (fields, h, w, fx, fy) => {
  const n = h * w
  const u = new Float64Array(n),
    v = new Float64Array(n),
    rays = new Float64Array(n * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      u[i] = (x - w / 2) / fx
      v[i] = (y - h / 2) / fy
      const len = Math.hypot(u[i], v[i], 1)
      rays[i * 3] = u[i] / len
      rays[i * 3 + 1] = v[i] / len
      rays[i * 3 + 2] = 1 / len
    }
  const { up, up_conf, lat, lat_conf } = fields
  const sin_lat = Float64Array.from(lat, Math.sin)
  const clip = s => Math.min(Math.max(s, -1 + 1e-6), 1 - 1e-6)

  const cost = g => {
    let up_sum = 0,
      lat_sum = 0
    for (let i = 0; i < n; i++) {
      const a = g[0] - g[2] * u[i],
        b = g[1] - g[2] * v[i]
      const norm = Math.max(Math.hypot(a, b), 1e-12)
      const ru = up[i] - a / norm,
        rv = up[n + i] - b / norm
      up_sum += huber(ru * ru + rv * rv, UP_SCALE)[0] * up_conf[i]
      const rl = sin_lat[i] - clip(rays[i * 3] * g[0] + rays[i * 3 + 1] * g[1] + rays[i * 3 + 2] * g[2])
      lat_sum += huber(rl * rl, LAT_SCALE)[0] * lat_conf[i]
    }
    return up_sum / n + lat_sum / n
  }

  const grad_hess = (g, basis) => {
    const grad = [0, 0],
      hess = [0, 0, 0, 0]
    for (let i = 0; i < n; i++) {
      const a = g[0] - g[2] * u[i],
        b = g[1] - g[2] * v[i]
      const norm12 = Math.max(Math.hypot(a, b), 1e-12)
      const ru = up[i] - a / norm12,
        rv = up[n + i] - b / norm12
      let [, wu] = huber(ru * ru + rv * rv, UP_SCALE)
      wu *= up_conf[i]
      const nn = Math.max(Math.hypot(a, b), 1e-6)
      const n3 = nn * nn * nn
      const jn = [1 / nn - (a * a) / n3, -(a * b) / n3, -(a * b) / n3, 1 / nn - (b * b) / n3]
      const jp = [
        [basis[0][0] - u[i] * basis[2][0], basis[0][1] - u[i] * basis[2][1]],
        [basis[1][0] - v[i] * basis[2][0], basis[1][1] - v[i] * basis[2][1]]
      ]
      const j = [
        [jn[0] * jp[0][0] + jn[1] * jp[1][0], jn[0] * jp[0][1] + jn[1] * jp[1][1]],
        [jn[2] * jp[0][0] + jn[3] * jp[1][0], jn[2] * jp[0][1] + jn[3] * jp[1][1]]
      ]
      for (let k = 0; k < 2; k++) {
        grad[k] += wu * (j[0][k] * ru + j[1][k] * rv)
        for (let l = 0; l < 2; l++) hess[k * 2 + l] += wu * (j[0][k] * j[0][l] + j[1][k] * j[1][l])
      }
      const rl = sin_lat[i] - clip(rays[i * 3] * g[0] + rays[i * 3 + 1] * g[1] + rays[i * 3 + 2] * g[2])
      let [, wl] = huber(rl * rl, LAT_SCALE)
      wl *= lat_conf[i]
      const jl = [0, 1].map(
        k => rays[i * 3] * basis[0][k] + rays[i * 3 + 1] * basis[1][k] + rays[i * 3 + 2] * basis[2][k]
      )
      for (let k = 0; k < 2; k++) {
        grad[k] += wl * jl[k] * rl
        for (let l = 0; l < 2; l++) hess[k * 2 + l] += wl * jl[k] * jl[l]
      }
    }
    return { grad, hess }
  }
  return { cost, grad_hess }
}

const householder = x => {
  const sigma = Math.max(x[0] * x[0] + x[1] * x[1], 1e-7)
  const norm = Math.hypot(...x)
  const vp = x[2] < 0 ? x[2] - norm : -sigma / (x[2] + norm)
  const beta = (2 * vp * vp) / (sigma + vp * vp)
  return [[x[0] / vp, x[1] / vp, 1], beta]
}
const j_plus = x => {
  const [v, beta] = householder(x)
  return [0, 1, 2].map(r => [0, 1].map(c => (r === c ? 1 : 0) - beta * v[r] * v[c]))
}
const plus = (x, d) => {
  const nd = Math.hypot(d[0], d[1])
  const sinc = nd < 1e-7 ? 1 : Math.sin(nd) / nd
  const e = [sinc * d[0], sinc * d[1], Math.cos(nd)]
  const [v, beta] = householder(x)
  const dot = v[0] * e[0] + v[1] * e[1] + v[2] * e[2]
  const norm = Math.hypot(...x)
  return e.map((ei, i) => norm * (ei - v[i] * beta * dot))
}
const roll_pitch = g => {
  const [x, y, z] = g
  const pitch = Math.asin(Math.min(Math.max(z, -1), 1))
  let roll = Math.asin(Math.min(Math.max(-x / (Math.sqrt(Math.max(1 - z * z, 0)) + 1e-4), -1), 1))
  if (y >= 0) roll = -roll - Math.PI * Math.sign(x)
  return [roll, pitch]
}

const fit = (geo, steps = 30) => {
  let g = [0, -1, 0],
    lambda = 0.1
  let prev = geo.cost(g)
  for (let s = 0; s < steps; s++) {
    const { grad, hess } = geo.grad_hess(g, j_plus(g))
    const d0 = Math.max(hess[0] * lambda, 1e-6),
      d1 = Math.max(hess[3] * lambda, 1e-6)
    const A = hess[0] + d0,
      B = hess[1],
      C = hess[2],
      D = hess[3] + d1
    const det = A * D - B * C
    const delta = det ? [(D * grad[0] - B * grad[1]) / det, (A * grad[1] - C * grad[0]) / det] : [0, 0]
    g = plus(g, delta)
    const next = geo.cost(g)
    lambda = Math.min(Math.max(lambda * (next > prev ? 10 : 0.1), 1e-6), 1e2)
    if (Math.abs(next - prev) <= 1e-8 + 1e-8 * Math.abs(prev)) break
    prev = next
  }
  return { g, cost: geo.cost(g) }
}

const FILE = 'chrome-2x.png'
const pre = await preprocess(FILE)
const session = await ort.InferenceSession.create(model_path('geocalib_fields.onnx'))
const out = await session.run({ image: new ort.Tensor('float32', pre.image, [1, 3, pre.th, pre.tw]) })
await session.release()
const fields = {
  up: out.up_field.data,
  up_conf: out.up_confidence.data,
  lat: out.latitude_field.data,
  lat_conf: out.latitude_confidence.data
}
const at = focal => fit(geometry(fields, pre.th, pre.tw, focal * pre.scale_x, focal * pre.scale_y))
const phi = (Math.sqrt(5) - 1) / 2
let lo = Math.log(0.3 * pre.ow),
  hi = Math.log(5 * pre.ow)
let a = hi - phi * (hi - lo),
  b = lo + phi * (hi - lo)
let fa = at(Math.exp(a)).cost,
  fb = at(Math.exp(b)).cost
for (let i = 0; i < 24; i++) {
  if (fa < fb) {
    hi = b
    b = a
    fb = fa
    a = hi - phi * (hi - lo)
    fa = at(Math.exp(a)).cost
  } else {
    lo = a
    a = b
    fa = fb
    b = lo + phi * (hi - lo)
    fb = at(Math.exp(b)).cost
  }
}
const f = Math.exp((lo + hi) / 2)
const [roll, pitch] = roll_pitch(at(f).g)
const [w, h] = [pre.ow, pre.oh]
const y_mid = h / 2 + f * Math.tan(pitch)
const slope = Math.tan(roll)
const line = [
  [0, y_mid - (slope * w) / 2],
  [w, y_mid + slope * (w - w / 2)]
]
const deg = r => (r * 180) / Math.PI
const result = { roll_deg: deg(roll), pitch_deg: deg(pitch), focal_px: f, size: [w, h], horizon: line }
writeFileSync('horizon.json', JSON.stringify(result, null, 1))

const { data } = await read_rgb(FILE)
const img = cv.matFromArray(h, w, cv.CV_8UC3, data)
cv.line(
  img,
  new cv.Point(0, Math.trunc(line[0][1])),
  new cv.Point(w, Math.trunc(line[1][1])),
  new cv.Scalar(255, 200, 90),
  4
)
const small = new cv.Mat()
cv.resize(img, small, new cv.Size(576, 768), 0, 0, cv.INTER_LINEAR)
await write_raw('horizon-check.png', small.data, 576, 768, 3)
const r2 = v => Math.round(v * 100) / 100
console.log(
  JSON.stringify({ roll_deg: r2(result.roll_deg), pitch_deg: r2(result.pitch_deg), focal_px: r2(f), size: [w, h] }),
  `[${line.map(p => Math.round(p[1])).join(', ')}]`
)
