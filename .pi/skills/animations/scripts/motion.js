/**
 * 10 motion. Photo posters: tone, branches, breeze, and cars as CSS keyframes, from sorted.svg.
 *   node motion.js sorted.svg moving.svg person-ways.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { mint_itemid } from './itemid.js'
import { opencv, sharp } from './lib.js'
import { fixed, general, python_random } from './py-compat.js'

const [source, out, ways_file] = process.argv.slice(2)
const cv = await opencv()
let s = readFileSync(source, 'utf8')
const ways = JSON.parse(readFileSync(ways_file, 'utf8'))
const objects = Object.fromEntries(JSON.parse(readFileSync('labels.json', 'utf8')).map(o => [o.id, o]))
const gray = async file => {
  const { data, info } = await sharp(file).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), w: info.width, h: info.height }
}
const label = await gray('labels.png')
const LAYERS = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']
const defs = []
const random = python_random(7)
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))

/** numpy's default (linear) percentile. */
const percentile = (values, q) => {
  const sorted = Float64Array.from(values).sort()
  const at = (q / 100) * (sorted.length - 1)
  const lo = Math.floor(at),
    hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}
const mean = values => values.reduce((a, b) => a + b, 0) / values.length
const max = values => values.reduce((m, v) => (v > m ? v : m), -Infinity)
const where = (mask, width) => {
  const ys = [],
    xs = []
  for (let k = 0; k < mask.length; k++)
    if (mask[k]) {
      ys.push(Math.floor(k / width))
      xs.push(k % width)
    }
  return { ys, xs }
}
const label_is = (plane, value) => Uint8Array.from(plane.data, v => (v === value ? 1 : 0))
const replace_first = (text, find, put) => {
  const at = text.indexOf(find)
  return at < 0 ? text : text.slice(0, at) + put + text.slice(at + find.length)
}

const span = (text, open_tag) => {
  const i = text.indexOf(open_tag)
  if (i < 0) throw new Error(`no ${open_tag}`)
  let depth = 0
  const tags = /<g\b|<\/g>/g
  tags.lastIndex = i
  for (let m; (m = tags.exec(text));) {
    depth += m[0] === '<g' ? 1 : -1
    if (depth === 0) return [i, m.index + m[0].length]
  }
}

const nested = (file, prefix, x, y, w, h) => {
  let svg = read(file).replace(/<animate\b[^>]*>|<\/animate>/g, '')
  for (const name of ['shadows', ...LAYERS]) {
    const symbol = new RegExp(`<symbol id="${name}"[^>]*>([\\s\\S]*?)</symbol>`).exec(svg)
    svg = replace_first(svg, symbol[0], '')
    const layer = name === 'shadows' ? 'tone' : name
    const use = new RegExp(`<use itemprop="${name === 'shadows' ? 'shadow' : name}" href="#${name}"[^>]*>(</use>)?`)
    svg = svg.replace(
      use,
      () => `<g data-layer="${layer}"${name === 'shadows' ? '' : ' opacity="0.5"'}>${symbol[1]}</g>`
    )
  }
  svg = svg.replace(/\sid="([^"]+)"/g, (_, id) => ` id="${prefix}${id}"`)
  svg = svg.replace(/href="#([^"]+)"/g, (_, id) => `href="#${prefix}${id}"`)
  svg = svg.replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`)
  svg = svg.replace(/\s(itemscope|itemid|itemtype|itemprop|tabindex|role|aria-[\w-]+|data-orientation)(="[^"]*")?/g, '')
  return svg.replace(
    /<svg\b[^>]*?(viewBox="[^"]*")[^>]*>/,
    (_, box) =>
      `<svg x="${general(x)}" y="${general(y)}" width="${general(w)}" height="${general(h)}" ${box} preserveAspectRatio="none">`
  )
}

const outline = (mask, width, height, dx, dy) => {
  const src = cv.matFromArray(height, width, cv.CV_8UC1, mask)
  const edges = new cv.MatVector(),
    hierarchy = new cv.Mat()
  cv.findContours(src, edges, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
  let d = ''
  for (let c = 0; c < edges.size(); c++) {
    const contour = edges.get(c)
    if (cv.contourArea(contour) > 50) {
      const p = contour.data32S
      const points = []
      for (let k = 0; k < p.length; k += 2) points.push(`${general((p[k] + dx) / 2)} ${general((p[k + 1] + dy) / 2)}`)
      d += `M${points.join('L')}Z`
    }
    contour.delete()
  }
  for (const m of [src, edges, hierarchy]) m.delete()
  return d
}
const alpha = async file => {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return {
    data: Uint8Array.from({ length: info.width * info.height }, (_, k) => (data[k * 4 + 3] > 0 ? 1 : 0)),
    w: info.width,
    h: info.height
  }
}

const cam = json('horizon.json')
const f = cam.focal_px,
  [cw, ch] = cam.size
const pitch = (cam.pitch_deg * Math.PI) / 180,
  roll = (cam.roll_deg * Math.PI) / 180
const HEIGHT = 1.4
const ground = (u, v) => {
  const du = u - cw / 2,
    dv = v - ch / 2
  const x = du * Math.cos(roll) + dv * Math.sin(roll)
  const y = -du * Math.sin(roll) + dv * Math.cos(roll)
  const t = y / f
  const Z = (HEIGHT * (Math.cos(pitch) + t * Math.sin(pitch))) / (t * Math.cos(pitch) - Math.sin(pitch))
  const zc = -HEIGHT * Math.sin(pitch) + Z * Math.cos(pitch)
  return [(x * zc) / f, Z, zc]
}

const place = {}
for (const mover of Object.keys(ways)) {
  const [x0, y0] = json(`${mover}-whole.json`).crop
  const cut = await alpha(`${mover}-whole.png`)
  const { ys, xs } = where(cut.data, cut.w)
  const cutoff = percentile(ys, 97)
  place[mover] = ground(x0 + mean(xs.filter((_, k) => ys[k] >= cutoff)), y0 + max(ys))
}
const lanes = []
for (const mover of Object.keys(ways).sort((a, b) => place[a][1] - place[b][1])) {
  const last = lanes.at(-1)
  if (
    last &&
    Math.abs(place[mover][1] - place[last[0]][1]) < 2.5 &&
    ways[mover] === ways[last[0]] &&
    ways[last[0]] !== 'away'
  )
    last.push(mover)
  else lanes.push([mover])
}
const lane_of = Object.fromEntries(lanes.flatMap((lane, n) => lane.map(m => [m, n])))
console.log('lanes', JSON.stringify(lanes.map(lane => lane.map(m => [m, Math.round(place[m][1] * 10) / 10]))))

const VEHICLE_NAMES = ['car', 'SUV', 'pickup truck']
for (const [mover, way] of Object.entries(ways)) {
  const [x0, y0, x1, y1] = json(`${mover}-whole.json`).crop
  const cut = await alpha(`${mover}-whole.png`)
  defs.push(`<clipPath id="whole-${mover}"><path d="${outline(cut.data, cut.w, cut.h, x0, y0)}"></path></clipPath>`)
  const body = nested(`rebake/posters/${mover}.svg`, `${mover}-`, x0 / 2, y0 / 2, (x1 - x0) / 2, (y1 - y0) / 2)
  let [i, j] = span(s, `<g id="${mover}"`)
  const head = replace_first(/^<g [^>]*>/.exec(s.slice(i, j))[0], '>', ` clip-path="url(#whole-${mover})">`)
  const lane = lane_of[mover]
  const zc = mean(lanes[lane].map(m => place[m][2]))
  const reach = (30 * f) / zc / 2
  const duration = 14 + 3 * lane,
    delay = -5 * lane
  let far = null
  for (const o of Object.values(objects)) {
    if (!VEHICLE_NAMES.includes(o.name) || !(o.px > 0)) continue
    const found = where(label_is(label, o.mask + 1), label.w)
    if (!far || max(found.ys) < max(far.ys)) far = found
  }
  const vx = mean(far.xs),
    vy = max(far.ys)
  const car =
    way === 'away'
      ? `<g class="car away" style="transform-origin: ${fixed(vx, 0)}px ${fixed(vy, 0)}px; animation-duration: ${duration}s; animation-delay: ${delay}s">${head}${body}</g></g>`
      : `<g class="car" style="--way: ${way}; --reach: ${fixed(reach, 0)}px; --rise: ${fixed(reach * Math.tan(roll), 1)}px; animation-duration: ${duration}s; animation-delay: ${delay}s">${head}${body}</g></g>`
  let casts = ''
  for (const o of Object.values(objects)) {
    if (o.caster === mover && s.includes(`<g id="${o.id}"`)) {
      const [a, b] = span(s, `<g id="${o.id}"`)
      casts += s.slice(a, b)
      s = s.slice(0, a) + s.slice(b)
      ;[i, j] = span(s, `<g id="${mover}"`)
    }
  }
  s = casts
    ? s.slice(0, i) + replace_first(car, '</g></g>', `${casts}</g></g>`) + s.slice(j)
    : s.slice(0, i) + car + s.slice(j)
}

const street = json('street.json')
const [sx0, sy0, sx1, sy1] = street.crop
defs.push(
  `<g id="street-paint">${nested('rebake/posters/street.svg', 'street-', sx0 / 2, sy0 / 2, (sx1 - sx0) / 2, (sy1 - sy0) / 2)}</g>`
)
const BW = label.w * 2,
  BH = label.h * 2
const big = new Uint8Array(BW * BH)
for (let y = 0; y < BH; y++)
  for (let x = 0; x < BW; x++) big[y * BW + x] = label.data[Math.floor(y / 2) * label.w + Math.floor(x / 2)]
for (const band of ['midground', 'foreground']) {
  const movers = Object.keys(ways).filter(m => objects[m].band === band)
  if (!movers.length) continue
  const hole = new Uint8Array(BW * BH)
  for (const m of movers) {
    big.forEach((v, k) => {
      if (v === objects[m].mask + 1) hole[k] = 1
    })
    const [wx0, wy0, wx1, wy1] = json(`${m}-whole.json`).crop
    const cut = await alpha(`${m}-whole.png`)
    for (let y = 0; y < Math.min(cut.h, wy1 - wy0); y++)
      for (let x = 0; x < Math.min(cut.w, wx1 - wx0); x++)
        if (cut.data[y * cut.w + x]) hole[(y + wy0) * BW + x + wx0] = 1
  }
  const src = cv.matFromArray(BH, BW, cv.CV_8UC1, hole)
  const grown = new cv.Mat()
  const kernel = cv.Mat.ones(9, 9, cv.CV_8U)
  cv.dilate(src, grown, kernel)
  const cw_ = Math.min(sx1, BW) - sx0,
    ch_ = Math.min(sy1, BH) - sy0
  const cropped = new Uint8Array(cw_ * ch_)
  for (let y = 0; y < ch_; y++)
    cropped.set(grown.data.subarray((y + sy0) * BW + sx0, (y + sy0) * BW + sx0 + cw_), y * cw_)
  for (const m of [src, grown, kernel]) m.delete()
  defs.push(`<clipPath id="street-hole-${band}"><path d="${outline(cropped, cw_, ch_, sx0, sy0)}"></path></clipPath>`)
  const fill = `<g id="street-${band}" itemscope="" itemprop="object" data-name="street" clip-path="url(#street-hole-${band})"><use href="#street-paint"></use></g>`
  const [, j] = span(s, `<g id="rest-${band}"`)
  s = s.slice(0, j) + fill + s.slice(j)
}

const start = path => {
  const m = / d="[mM]\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(path)
  return [Number(m[1]), Number(m[2])]
}
const kmeans = (points, k) => {
  let centers = random.sample(points, k)
  let groups = []
  for (let round = 0; round < 20; round++) {
    groups = centers.map(() => [])
    points.forEach((p, n) => {
      let best = 0
      for (let c = 1; c < k; c++)
        if (
          (p[0] - centers[c][0]) ** 2 + (p[1] - centers[c][1]) ** 2 <
          (p[0] - centers[best][0]) ** 2 + (p[1] - centers[best][1]) ** 2
        )
          best = c
      groups[best].push(n)
    })
    centers = groups.map((g, c) =>
      g.length
        ? [g.reduce((a, n) => a + points[n][0], 0) / g.length, g.reduce((a, n) => a + points[n][1], 0) / g.length]
        : centers[c]
    )
  }
  return [groups, centers]
}
const shapes = paths =>
  LAYERS.filter(layer => paths.some(([l]) => l === layer))
    .map(
      layer =>
        `<g data-layer="${layer}" opacity="0.5">${paths
          .filter(([l]) => l === layer)
          .map(([, p]) => p)
          .join('')}</g>`
    )
    .join('')

let branches = 0
let n = -1
for (const tree of Object.values(objects).filter(o => o.name === 'tree' && s.includes(`<g id="${o.id}"`))) {
  n++
  const [i, j] = span(s, `<g id="${tree.id}"`)
  const block = s.slice(i, j)
  let head = /^<g [^>]*>/.exec(block)[0]
  const paths = []
  for (const m of block.matchAll(/<g data-layer="(\w+)" opacity="0.5">([\s\S]*?)<\/g>/g))
    for (const p of m[2].match(/<path [^>]*\/?>(?:<\/path>)?/g) ?? []) paths.push([m[1], p])
  const { ys, xs } = where(label_is(label, tree.mask + 1), label.w)
  const base_y = percentile(ys, 99)
  const cut97 = percentile(ys, 97)
  const base_x = mean(xs.filter((_, k) => ys[k] >= cut97))
  const low = paths.map(([, p]) => start(p)[1]).sort((a, b) => a - b)[Math.trunc(paths.length * 0.8)]
  const trunk = paths.filter(([, p]) => start(p)[1] > low && Math.abs(start(p)[0] - base_x) < 18)
  const in_trunk = new Set(trunk.map(([l, p]) => `${l}\u0000${p}`))
  const crown = paths.filter(([l, p]) => !in_trunk.has(`${l}\u0000${p}`))
  const [groups, centers] = kmeans(
    crown.map(([, p]) => start(p)),
    Math.min(6, crown.length)
  )
  const starts = paths.map(([, p]) => start(p)[0])
  const left = Math.min(...starts),
    right = Math.max(...starts)
  defs.push(`<clipPath id="clip-${tree.id}">${paths.map(([, p]) => p).join('')}</clipPath>`)
  let inner = `<g data-layer="tone" clip-path="url(#clip-${tree.id})"><use href="#shadows"></use></g>${shapes(trunk)}`
  groups.forEach((g, b) => {
    if (!g.length) return
    const [bx, by] = centers[b]
    const px = base_x + (bx - base_x) * 0.2,
      py = by + (base_y - by) * 0.35
    const lag = ((bx - left) / Math.max(1, right - left)) * 0.8
    inner += `<g class="branch" style="--a: ${fixed(random.uniform(1.2, 2.5), 1)}; transform-origin: ${fixed(px, 0)}px ${fixed(py, 0)}px; animation-delay: ${fixed(lag, 2)}s">${shapes(g.map(k => crown[k]))}</g>`
    branches++
  })
  head = `${head.slice(0, -1)} class="tree" style="transform-origin: ${fixed(base_x, 0)}px ${fixed(base_y, 0)}px; animation-duration: ${fixed(3.2 + 0.7 * n, 1)}s; animation-delay: ${fixed(-1.1 * n, 1)}s">`
  s = s.slice(0, i) + head + inner + '</g>' + s.slice(j)
}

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
const distance = {}
for (const o of Object.values(objects)) {
  if (!STANDING.has(o.name) || !(o.px > 0)) continue
  const { ys, xs } = where(label_is(label, o.mask + 1), label.w)
  const cutoff = percentile(ys, 97)
  distance[o.id] = ground(2 * mean(xs.filter((_, k) => ys[k] >= cutoff)), 2 * max(ys))[1]
}
for (const lane of lanes) {
  const far = Math.max(...lane.map(m => place[m][1]))
  for (const mover of lane) distance[mover] = far
  for (const name of Object.keys(distance))
    if (!(name in ways) && !VEHICLE_NAMES.includes(objects[name].name) && distance[name] < far + 1.5)
      distance[name] = Math.min(distance[name], far - 0.1)
}
const order = json('labels-order.json')
for (let pass = 0; pass < Object.keys(distance).length; pass++)
  for (const [a, b] of order)
    if (a in distance && b in distance && distance[a] >= distance[b]) distance[a] = distance[b] - 0.1

const children = text => {
  const found = []
  let depth = 0,
    from = 0
  for (const m of text.matchAll(/<g\b[^>]*>|<\/g>/g)) {
    if (m[0].startsWith('<g')) {
      if (depth === 0) from = m.index
      depth++
    } else {
      depth--
      if (depth === 0) found.push(text.slice(from, m.index + m[0].length))
    }
  }
  return found
}
for (const band of ['midground', 'foreground']) {
  const [i, j] = span(s, `<g itemprop="band" data-band="${band}">`)
  const head = /^<g [^>]*>/.exec(s.slice(i, j))[0]
  const parts = children(s.slice(i + head.length, j - 4))
  const key = part => {
    const found = /<g id="([^"]+)" itemscope/.exec(part)
    const name = found ? found[1] : ''
    return name in distance ? [1, -distance[name]] : [0, 0]
  }
  const ordered = parts
    .map((p, k) => [key(p), k, p])
    .sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || a[1] - b[1])
    .map(([, , p]) => p)
  s = s.slice(0, i) + head + ordered.join('') + '</g>' + s.slice(j)
}
console.log(
  'distance',
  JSON.stringify(
    Object.fromEntries(
      Object.entries(distance)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => [k, Math.round(v * 10) / 10])
    )
  )
)

const STYLE =
  '<style>@keyframes breeze { 0%, 100% { rotate: -0.5deg } 50% { rotate: 0.75deg } } ' +
  '@keyframes branch { 0%, 100% { rotate: calc(var(--a) * -0.6deg) } 50% { rotate: calc(var(--a) * 1deg) } } ' +
  '.tree { animation: breeze 4s ease-in-out infinite } .branch { animation: branch 2.6s ease-in-out infinite } ' +
  '@keyframes drive { 0%, 30% { translate: 0; opacity: 1; animation-timing-function: ease-in } ' +
  '50% { translate: calc(var(--way) * var(--reach)) calc(var(--way) * var(--rise)); opacity: 1; animation-timing-function: step-end } ' +
  '50.01% { translate: calc(var(--way) * -1 * var(--reach)) calc(var(--way) * -1 * var(--rise)); opacity: 0 } ' +
  '50.02% { translate: calc(var(--way) * -1 * var(--reach)) calc(var(--way) * -1 * var(--rise)); opacity: 1; animation-timing-function: ease-out } ' +
  '70%, 100% { translate: 0; opacity: 1 } } .car { animation: drive 14s linear infinite } ' +
  '@keyframes away { 0% { scale: 1.8; opacity: 0; animation-timing-function: ease-out } 8% { opacity: 1 } 25%, 35% { scale: 1; animation-timing-function: ease-in } 88% { opacity: 1 } 100% { scale: 0.12; opacity: 0 } } ' +
  '.car.away { animation-name: away }</style>'
s = s.replace(/<g data-layer="tone" mask="url\(#tone-[^)]+\)"><use href="#shadows"><\/use><\/g>/g, '')
s = s.replace(/<mask id="tone-[^"]+" maskUnits="userSpaceOnUse">[\s\S]*?<\/mask>/g, '')
s = replace_first(s, '<g id="objects">', '<g id="objects"><use data-layer="tone" href="#shadows"></use>')
s = s.replace(/(<svg[^>]*>)/, (_, open) => open + STYLE)
s = replace_first(s, '<defs>', `<defs>${defs.join('')}`)
writeFileSync(out, mint_itemid(s))
console.log('cars', Object.keys(ways).length, 'trees', n + 1, 'branches', branches, 'size', s.length)
