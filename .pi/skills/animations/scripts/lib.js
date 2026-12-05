/**
 * Library: models, OpenCV, sharp, and file helpers. Models load from artifacts/poster-node under the repo root.
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const root = join(here, '../../../..')
export const home = join(root, 'artifacts/poster-node')
const require = createRequire(join(home, 'package.json'))

export const sharp = require('sharp')
export const ort = require('onnxruntime-node')
const hf_module = await import(pathToFileURL(require.resolve('@huggingface/transformers')).href)
const hf = hf_module.env ? hf_module : hf_module.default
hf.env.cacheDir = join(home, 'hf')
export { hf }

let cv_ready
/** @returns {Promise<any>} */
export const opencv = () =>
  (cv_ready ??= new Promise(ok => {
    const loaded = require('@techstark/opencv-js')
    Promise.resolve(loaded).then(cv => (cv.Mat ? ok(cv) : (cv.onRuntimeInitialized = () => ok(cv))))
  }))

export const model_path = name => join(home, 'models', name)

/**
 * An image as packed RGB bytes.
 * @param {string} file
 */
export const read_rgb = async file => {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, w: info.width, h: info.height }
}

/** @param {string} file @param {Uint8Array} data @param {number} w @param {number} h @param {number} channels */
export const write_raw = (file, data, w, h, channels) =>
  sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    raw: { width: w, height: h, channels }
  })
    .toColourspace(channels === 1 ? 'b-w' : 'srgb')
    .png()
    .toFile(file)

const NPY_TYPES = {
  '|b1': Uint8Array,
  '|u1': Uint8Array,
  '<f4': Float32Array,
  '<f8': Float64Array,
  '<i8': BigInt64Array
}

/**
 * A numpy `.npy` file: its shape, dtype, and typed data.
 * @param {string} file
 */
export const read_npy = file => {
  const bytes = readFileSync(file)
  const header_len = bytes.readUInt16LE(8)
  const header = bytes.subarray(10, 10 + header_len).toString('latin1')
  const descr = /'descr':\s*'([^']+)'/.exec(header)[1]
  const shape = /'shape':\s*\(([^)]*)\)/
    .exec(header)[1]
    .split(',')
    .filter(s => s.trim())
    .map(Number)
  if (/'fortran_order':\s*True/.test(header)) throw new Error(`${file}: Fortran order`)
  const Type = NPY_TYPES[descr]
  if (!Type) throw new Error(`${file}: dtype ${descr}`)
  const start = 10 + header_len
  const body = bytes.subarray(start)
  const data = new Type(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength))
  return { shape, descr, data }
}

/**
 * Write a `.npy` file numpy reads back.
 * @param {string} file @param {number[]} shape @param {Uint8Array | Float32Array | Float64Array} data @param {string} descr
 */
export const write_npy = (file, shape, data, descr) => {
  const dims = shape.length === 1 ? `${shape[0]},` : shape.join(', ')
  let header = `{'descr': '${descr}', 'fortran_order': False, 'shape': (${dims}), }`
  const total = 10 + header.length + 1
  header += ' '.repeat((64 - (total % 64)) % 64) + '\n'
  const head = Buffer.alloc(10)
  head.write('\x93NUMPY', 0, 'latin1')
  head[6] = 1
  head[7] = 0
  head.writeUInt16LE(header.length, 8)
  writeFileSync(
    file,
    Buffer.concat([head, Buffer.from(header, 'latin1'), Buffer.from(data.buffer, data.byteOffset, data.byteLength)])
  )
}

const iou = (a, b) => {
  const x0 = Math.max(a[0], b[0]),
    y0 = Math.max(a[1], b[1])
  const x1 = Math.min(a[2], b[2]),
    y1 = Math.min(a[3], b[3])
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
  return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i)
}

const WORDS_MAX = 80
const STRIDE = 32
const SIDE = 640
let world, clip

/**
 * YOLO-World with any words, as Ultralytics runs it: letterbox to 640 on the
 * long side, padded to a multiple of 32, then per-class non-max suppression.
 * Boxes are whole pixels, as `int()` makes them, unless `exact` asks for floats.
 * @param {string} file @param {string[]} words @param {number} conf @param {boolean} [exact]
 * @returns {Promise<[number, string, number[]][]>} confidence, word, box
 */
export const find_words = async (file, words, conf, exact = false) => {
  if (words.length > WORDS_MAX) throw new Error(`at most ${WORDS_MAX} words`)
  world ??= await ort.InferenceSession.create(model_path('yolo-world.onnx'))
  clip ??= {
    tokenizer: await hf.AutoTokenizer.from_pretrained('Xenova/clip-vit-base-patch32'),
    model: await hf.CLIPTextModelWithProjection.from_pretrained('Xenova/clip-vit-base-patch32', { dtype: 'fp32' })
  }
  const { text_embeds } = await clip.model(clip.tokenizer(words, { padding: true, truncation: true }))
  const feats = new Float32Array(WORDS_MAX * 512)
  for (let i = 0; i < words.length; i++) {
    let s = 0
    for (let j = 0; j < 512; j++) s += text_embeds.data[i * 512 + j] ** 2
    s = Math.sqrt(s)
    for (let j = 0; j < 512; j++) feats[i * 512 + j] = text_embeds.data[i * 512 + j] / s
  }
  const { data, w, h } = await read_rgb(file)
  const r = Math.min(SIDE / w, SIDE / h)
  const nw = Math.round(w * r),
    nh = Math.round(h * r)
  const W = Math.ceil(nw / STRIDE) * STRIDE,
    H = Math.ceil(nh / STRIDE) * STRIDE
  const left = Math.round((W - nw) / 2 - 0.1),
    top = Math.round((H - nh) / 2 - 0.1)
  const cv = await opencv()
  const src = cv.matFromArray(h, w, cv.CV_8UC3, data)
  const small = new cv.Mat()
  cv.resize(src, small, new cv.Size(nw, nh), 0, 0, cv.INTER_LINEAR)
  const padded = new cv.Mat()
  cv.copyMakeBorder(
    small,
    padded,
    top,
    H - nh - top,
    left,
    W - nw - left,
    cv.BORDER_CONSTANT,
    new cv.Scalar(114, 114, 114)
  )
  const px = padded.data
  const input = new Float32Array(3 * W * H)
  for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) input[c * W * H + i] = px[i * 3 + c] / 255
  src.delete()
  small.delete()
  padded.delete()
  const out = await world.run({
    images: new ort.Tensor('float32', input, [1, 3, H, W]),
    txt_feats: new ort.Tensor('float32', feats, [1, WORDS_MAX, 512])
  })
  const o = out.output0,
    n = o.dims[2],
    d = o.data
  const found = []
  for (let j = 0; j < n; j++) {
    let best = 0,
      cls = 0
    for (let k = 0; k < words.length; k++)
      if (d[(4 + k) * n + j] > best) {
        best = d[(4 + k) * n + j]
        cls = k
      }
    if (best <= conf) continue
    const cx = d[j],
      cy = d[n + j],
      bw = d[2 * n + j],
      bh = d[3 * n + j]
    const clamp = (v, hi) => Math.min(Math.max(v, 0), hi)
    found.push({
      conf: best,
      cls,
      box: [
        clamp((cx - bw / 2 - left) / r, w),
        clamp((cy - bh / 2 - top) / r, h),
        clamp((cx + bw / 2 - left) / r, w),
        clamp((cy + bh / 2 - top) / r, h)
      ]
    })
  }
  found.sort((a, b) => b.conf - a.conf)
  const kept = []
  for (const f of found) if (!kept.some(k => k.cls === f.cls && iou(k.box, f.box) > 0.7)) kept.push(f)
  return kept.slice(0, 300).map(k => [k.conf, words[k.cls], exact ? k.box : k.box.map(Math.trunc)])
}

const SAM_ID = 'onnx-community/sam2.1-hiera-base-plus-ONNX'
let sam
/** Ultralytics' default `conf`: masks scored at or under it are dropped. */
const SAM_CONF = 0.25

const SAM_SIDE = 1024
const SAM_LOW = 256
const SAM_MEAN = [123.675, 116.28, 103.53]
const SAM_STD = [58.395, 57.12, 57.375]

/**
 * SAM 2.1 on one image, as Ultralytics runs it: the image letterboxed to 1024
 * at the top left, one mask per prompt (token 0 unless unstable), masks scored
 * at or under 0.25 dropped. The image is read once; each prompt gives a
 * full-size `Uint8Array` of 0 and 1, or null.
 * @param {string} file
 */
export const segmenter = async file => {
  sam ??= {
    model: await hf.Sam2Model.from_pretrained(SAM_ID, { dtype: 'fp32', device: 'cpu' }),
    box: await ort.InferenceSession.create(model_path('sam-decoder-box.onnx')),
    point: await ort.InferenceSession.create(model_path('sam-decoder-point.onnx')),
    box_points: await ort.InferenceSession.create(model_path('sam-decoder-box-points.onnx'))
  }
  const { data, w, h } = await read_rgb(file)
  const r = Math.min(SAM_SIDE / w, SAM_SIDE / h)
  const nw = Math.round(w * r),
    nh = Math.round(h * r)
  const cv = await opencv()
  const src = cv.matFromArray(h, w, cv.CV_8UC3, data)
  const small = new cv.Mat()
  cv.resize(src, small, new cv.Size(nw, nh), 0, 0, cv.INTER_LINEAR)
  const plane = SAM_SIDE * SAM_SIDE
  const pixels = new Float32Array(3 * plane)
  for (let c = 0; c < 3; c++) pixels.fill((114 - SAM_MEAN[c]) / SAM_STD[c], c * plane, (c + 1) * plane)
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++)
      for (let c = 0; c < 3; c++)
        pixels[c * plane + y * SAM_SIDE + x] = (small.data[(y * nw + x) * 3 + c] - SAM_MEAN[c]) / SAM_STD[c]
  src.delete()
  small.delete()
  const embeddings = await sam.model.get_image_embeddings({
    pixel_values: new hf.Tensor('float32', pixels, [1, 3, SAM_SIDE, SAM_SIDE])
  })
  const e = ['image_embeddings.0', 'image_embeddings.1', 'image_embeddings.2'].map(k => {
    const t = embeddings[k]
    return new ort.Tensor('float32', t.data, t.dims)
  })
  const span_h = (nh * SAM_LOW) / SAM_SIDE,
    span_w = (nw * SAM_LOW) / SAM_SIDE
  const full_size = low => {
    const mask = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      const sy = Math.min(Math.max(((y + 0.5) * span_h) / h - 0.5, 0), SAM_LOW - 1)
      const y0 = Math.floor(sy),
        y1 = Math.min(y0 + 1, SAM_LOW - 1),
        fy = sy - y0
      for (let x = 0; x < w; x++) {
        const sx = Math.min(Math.max(((x + 0.5) * span_w) / w - 0.5, 0), SAM_LOW - 1)
        const x0 = Math.floor(sx),
          x1 = Math.min(x0 + 1, SAM_LOW - 1),
          fx = sx - x0
        const top = low[y0 * SAM_LOW + x0] * (1 - fx) + low[y0 * SAM_LOW + x1] * fx
        const bottom = low[y1 * SAM_LOW + x0] * (1 - fx) + low[y1 * SAM_LOW + x1] * fx
        mask[y * w + x] = top * (1 - fy) + bottom * fy > 0 ? 1 : 0
      }
    }
    return mask
  }
  const scaled = (coords, dims) =>
    new ort.Tensor(
      'float32',
      Float32Array.from(coords, v => v * r),
      dims
    )
  const mask_of = async (kind, coords, dims, extra = {}) => {
    const session = sam[kind]
    const feeds = {
      prompt: scaled(coords, dims),
      labels: new ort.Tensor('int64', new BigInt64Array([1n]), [1, 1, 1]),
      ...extra,
      e0: e[0],
      e1: e[1],
      e2: e[2]
    }
    const out = await session.run(Object.fromEntries(session.inputNames.map(n => [n, feeds[n]])))
    if (out.iou_scores.data[0] <= SAM_CONF) return null
    return full_size(out.pred_masks.data)
  }
  return {
    w,
    h,
    box: box => mask_of('box', box, [1, 1, 4]),
    /** One prompt of a box and points; label 1 is in, 0 is out. */
    box_points: (box, points, labels) =>
      mask_of('box_points', box, [1, 1, 4], {
        box: scaled(box, [1, 1, 4]),
        points: scaled(points.flat(), [1, 1, points.length, 2]),
        labels: new ort.Tensor('int64', BigInt64Array.from(labels, BigInt), [1, 1, labels.length])
      }),
    points: async points => {
      const out = []
      for (const p of points) out.push(await mask_of('point', p, [1, 1, 1, 2]))
      return out.filter(Boolean)
    }
  }
}

let depth

const cubic = (t, A = -0.75) => {
  const x = Math.abs(t)
  if (x <= 1) return ((A + 2) * x - (A + 3)) * x * x + 1
  if (x < 2) return ((A * x - 5 * A) * x + 8 * A) * x - 4 * A
  return 0
}

/**
 * Torch's bicubic resize (`align_corners=False`, edge clamp) of one plane.
 * @param {Float32Array} src @param {number} sh @param {number} sw @param {number} h @param {number} w
 */
export const bicubic = (src, sh, sw, h, w) => {
  const out = new Float32Array(h * w)
  const sy = sh / h,
    sx = sw / w
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) * sy - 0.5,
      y0 = Math.floor(fy),
      ty = fy - y0
    const wy = [cubic(ty + 1), cubic(ty), cubic(1 - ty), cubic(2 - ty)]
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) * sx - 0.5,
        x0 = Math.floor(fx),
        tx = fx - x0
      const wx = [cubic(tx + 1), cubic(tx), cubic(1 - tx), cubic(2 - tx)]
      let v = 0
      for (let j = 0; j < 4; j++) {
        const yy = Math.min(Math.max(y0 - 1 + j, 0), sh - 1)
        for (let i = 0; i < 4; i++) v += wy[j] * wx[i] * src[yy * sw + Math.min(Math.max(x0 - 1 + i, 0), sw - 1)]
      }
      out[y * w + x] = v
    }
  }
  return out
}

/**
 * Torch's antialiased bicubic resize (PIL's kernel, a = -0.5) of interleaved bytes, one axis at a time,
 * rounded to bytes after each pass as torchvision does for `uint8`.
 * @param {Uint8Array} src @param {number} sw @param {number} sh @param {number} channels @param {number} w @param {number} h
 */
export const resize_aa = (src, sw, sh, channels, w, h) => {
  const weights = (size_in, size_out) => {
    const scale = size_in / size_out
    const support = 2 * Math.max(scale, 1)
    const inv = 1 / Math.max(scale, 1)
    return Array.from({ length: size_out }, (_, i) => {
      const center = (i + 0.5) * scale
      const lo = Math.max(Math.trunc(center - support + 0.5), 0)
      const hi = Math.min(Math.trunc(center + support + 0.5), size_in)
      const ws = []
      for (let j = lo; j < hi; j++) ws.push(cubic((j - center + 0.5) * inv, -0.5))
      const total = ws.reduce((a, b) => a + b, 0)
      return { lo, ws: ws.map(v => v / total) }
    })
  }
  const byte = v => Math.min(Math.max(Math.round(v), 0), 255)
  const across = new Uint8Array(w * sh * channels)
  const wx = weights(sw, w)
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < channels; c++) {
        let v = 0
        wx[x].ws.forEach((k, j) => (v += k * src[(y * sw + wx[x].lo + j) * channels + c]))
        across[(y * w + x) * channels + c] = byte(v)
      }
  const out = new Uint8Array(w * h * channels)
  const wy = weights(sh, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < channels; c++) {
        let v = 0
        wy[y].ws.forEach((k, j) => (v += k * across[((wy[y].lo + j) * w + x) * channels + c]))
        out[(y * w + x) * channels + c] = byte(v)
      }
  return out
}

const DEPTH_SIDE = 518
const DEPTH_MULTIPLE = 14
const DEPTH_MEAN = [0.485, 0.456, 0.406]
const DEPTH_STD = [0.229, 0.224, 0.225]

/**
 * Depth Anything V2 Small as the Python pipeline gives it: the image resized
 * as DPT does, the model's depth resized bicubic to the image, and its 0 to
 * 255 picture (`picture`).
 * @param {string} file
 */
export const depth_of = async file => {
  depth ??= await hf.pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', {
    dtype: 'fp32',
    device: 'cpu'
  })
  const { data, w, h } = await read_rgb(file)
  const fit = v => Math.max(Math.round(v / DEPTH_MULTIPLE) * DEPTH_MULTIPLE, 0)
  const scale = Math.abs(1 - DEPTH_SIDE / w) < Math.abs(1 - DEPTH_SIDE / h) ? DEPTH_SIDE / w : DEPTH_SIDE / h
  const nw = fit(scale * w),
    nh = fit(scale * h)
  const resized = resize_aa(data, w, h, 3, nw, nh)
  const plane = nw * nh
  const pixels = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++) pixels[c * plane + i] = (resized[i * 3 + c] / 255 - DEPTH_MEAN[c]) / DEPTH_STD[c]
  const { predicted_depth } = await depth.model({ pixel_values: new hf.Tensor('float32', pixels, [1, 3, nh, nw]) })
  const [sh, sw] = predicted_depth.dims.slice(-2)
  const values = bicubic(predicted_depth.data, sh, sw, h, w)
  let lo = Infinity,
    hi = -Infinity
  for (const v of values) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const picture = Uint8Array.from(values, v => Math.trunc(((v - lo) / (hi - lo)) * 255))
  return { values, picture, w, h }
}
