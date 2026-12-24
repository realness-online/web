/**
 * @typedef {{ fill: string, d: string }} Cell
 * @typedef {{ d: string, strength: number }} Edge
 * @typedef {[number, number, number]} Point
 */

const STEP = 0.5

/** @type {(reflect: boolean, at: number, control: number) => number} */
const mirror = (reflect, at, control) => (reflect ? 2 * at - control : at)
const TOLERANCE = 1.5
const CUBIC_ARGS = 4
const ARC_END_X = 5
const ARC_END_Y = 6
const ARC_ARGS = 7

/**
 * @param {string} d
 * @param {number} [step]
 * @returns {Array<[number, number] | null>}
 */
export const sample_path = (d, step = STEP) => {
  /** @type {Array<[number, number] | null>} */
  const out = []
  let x = 0
  let y = 0
  let start_x = 0
  let start_y = 0
  let control_x = 0
  let control_y = 0
  let previous = ''
  /** @param {number} to_x @param {number} to_y */
  const line = (to_x, to_y) => {
    const n = Math.max(1, Math.ceil(Math.hypot(to_x - x, to_y - y) / step))
    for (let i = 1; i <= n; i++)
      out.push([x + ((to_x - x) * i) / n, y + ((to_y - y) * i) / n])
    x = to_x
    y = to_y
  }
  /** @param {number[]} controls */
  const cubic = controls => {
    const [x1, y1, x2, y2, x3, y3] = controls
    const length =
      Math.hypot(x1 - x, y1 - y) +
      Math.hypot(x2 - x1, y2 - y1) +
      Math.hypot(x3 - x2, y3 - y2)
    const n = Math.max(1, Math.ceil(length / step))
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const u = 1 - t
      const a = u * u * u
      const b = 3 * u * u * t
      const c = 3 * u * t * t
      const e = t * t * t
      out.push([
        a * x + b * x1 + c * x2 + e * x3,
        a * y + b * y1 + c * y2 + e * y3
      ])
    }
    x = x3
    y = y3
  }
  for (const token of d.match(/[a-zA-Z][^a-zA-Z]*/g) || []) {
    const command = token[0].toUpperCase()
    const relative = token[0] !== command
    const v = (
      token.slice(1).match(/-?(?:\d*\.\d+|\d+)(?:e-?\d+)?/gi) || []
    ).map(Number)
    let i = 0
    /** @param {number} k */
    const at_x = k => v[k] + (relative ? x : 0)
    /** @param {number} k */
    const at_y = k => v[k] + (relative ? y : 0)
    if (command === 'Z') {
      line(start_x, start_y)
      out.push(null)
      previous = command
      continue
    }
    while (i < v.length) {
      if (command === 'M') {
        if (i === 0) {
          x = start_x = at_x(0)
          y = start_y = at_y(1)
          out.push(null, [x, y])
        } else line(at_x(i), at_y(i + 1))
        i += 2
      } else if (command === 'L') {
        line(at_x(i), at_y(i + 1))
        i += 2
      } else if (command === 'H') {
        line(at_x(i), y)
        i += 1
      } else if (command === 'V') {
        line(x, at_y(i))
        i += 1
      } else if (command === 'C' || command === 'S') {
        const smooth = command === 'S'
        const reflect = /[CS]/.test(previous)
        const x1 = smooth ? mirror(reflect, x, control_x) : at_x(i)
        const y1 = smooth ? mirror(reflect, y, control_y) : at_y(i + 1)
        const k = smooth ? i : i + 2
        control_x = at_x(k)
        control_y = at_y(k + 1)
        cubic([x1, y1, control_x, control_y, at_x(k + 2), at_y(k + 3)])
        i = k + CUBIC_ARGS
      } else if (command === 'Q' || command === 'T') {
        const smooth = command === 'T'
        const reflect = /[QT]/.test(previous)
        const qx = smooth ? mirror(reflect, x, control_x) : at_x(i)
        const qy = smooth ? mirror(reflect, y, control_y) : at_y(i + 1)
        const k = smooth ? i : i + 2
        const ex = at_x(k)
        const ey = at_y(k + 1)
        cubic([
          x + (2 / 3) * (qx - x),
          y + (2 / 3) * (qy - y),
          ex + (2 / 3) * (qx - ex),
          ey + (2 / 3) * (qy - ey),
          ex,
          ey
        ])
        control_x = qx
        control_y = qy
        i = k + 2
      } else if (command === 'A') {
        line(at_x(i + ARC_END_X), at_y(i + ARC_END_Y))
        i += ARC_ARGS
      } else break
      previous = command
    }
    previous = command
  }
  return out
}

/**
 * @param {Point[]} points
 * @returns {Map<string, number[]>}
 */
const grid_of = points => {
  /** @type {Map<string, number[]>} */
  const grid = new Map()
  points.forEach((p, k) => {
    const key = `${Math.floor(p[0] / TOLERANCE)},${Math.floor(p[1] / TOLERANCE)}`
    const cell = grid.get(key)
    if (cell) cell.push(k)
    else grid.set(key, [k])
  })
  return grid
}

/**
 * The cell nearest to a point, other than its own, within the tolerance.
 * @param {Map<string, number[]>} grid
 * @param {Point[]} points
 * @param {Point} point
 * @returns {number}
 */
const nearest_cell = (grid, points, [x, y, own]) => {
  const gx = Math.floor(x / TOLERANCE)
  const gy = Math.floor(y / TOLERANCE)
  let best = -1
  let best_distance = TOLERANCE * TOLERANCE
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const k of grid.get(`${gx + i},${gy + j}`) || []) {
        const p = points[k]
        if (p[2] === own) continue
        const distance = (p[0] - x) ** 2 + (p[1] - y) ** 2
        if (distance <= best_distance) {
          best_distance = distance
          const [, , cell] = p
          best = cell
        }
      }
  return best
}

const SRGB = {
  max: 255,
  knee: 0.04045,
  offset: 0.055,
  gamma: 2.4,
  slope: 12.92
}
/** sRGB to CIE XYZ, one row per axis; then the D65 white point */
const XYZ = [
  '0.4124 0.3576 0.1805',
  '0.2126 0.7152 0.0722',
  '0.0193 0.1192 0.9505'
].map(row => row.split(' ').map(Number))
const WHITE = '0.9505 1 1.089'.split(' ').map(Number)
const LAB = {
  knee: 0.008856,
  slope: 7.787,
  l: 116,
  l_offset: 16,
  a: 500,
  b: 200
}
const HEX_BASE = 16
const HEX_CHANNELS = [1, 3, 5]

/** @param {number} channel */
const linear = channel => {
  const c = channel / SRGB.max
  return c > SRGB.knee
    ? ((c + SRGB.offset) / (1 + SRGB.offset)) ** SRGB.gamma
    : c / SRGB.slope
}

/**
 * @param {string} hex
 * @returns {[number, number, number]}
 */
const as_lab = hex => {
  const rgb = HEX_CHANNELS.map(i =>
    linear(parseInt(hex.slice(i, i + 2), HEX_BASE))
  )
  /** @param {number} t */
  const f = t =>
    t > LAB.knee ? Math.cbrt(t) : LAB.slope * t + LAB.l_offset / LAB.l
  const [lx, ly, lz] = XYZ.map((row, axis) =>
    f(row.reduce((sum, weight, i) => sum + weight * rgb[i], 0) / WHITE[axis])
  )
  return [LAB.l * ly - LAB.l_offset, LAB.a * (lx - ly), LAB.b * (ly - lz)]
}

/** @param {number} n */
const fixed = n => n.toFixed(1)

/**
 * Borders where the edges of two cells run within the tolerance of each
 * other. Strength is the Lab color change between the two cells, 0 to 1.
 * @param {Cell[]} cells
 * @returns {Edge[]}
 */
export const close_edges = cells => {
  /** @type {Point[]} */
  const points = []
  const runs = cells.map((cell, own) =>
    sample_path(cell.d).map(p => {
      if (!p) return null
      /** @type {Point} */
      const point = [p[0], p[1], own]
      points.push(point)
      return point
    })
  )
  const grid = grid_of(points)
  const labs = cells.map(cell => as_lab(cell.fill))
  /** @type {Map<string, { a: number, b: number, d: string }>} */
  const borders = new Map()
  runs.forEach((run, own) => {
    let other = -1
    /** @type {Point[]} */
    let stretch = []
    const flush = () => {
      if (other > own && stretch.length > 1) {
        const key = `${own}-${other}`
        const border = borders.get(key) || { a: own, b: other, d: '' }
        border.d += `M${stretch.map(p => `${fixed(p[0])},${fixed(p[1])}`).join('L')}`
        borders.set(key, border)
      }
      stretch = []
    }
    for (const point of run) {
      if (!point) {
        flush()
        other = -1
        continue
      }
      const near = nearest_cell(grid, points, point)
      if (near !== other) {
        flush()
        other = near
      }
      stretch.push(point)
    }
    flush()
  })
  const list = [...borders.values()].map(({ a, b, d }) => ({
    d,
    strength: Math.hypot(...labs[a].map((v, k) => v - labs[b][k]))
  }))
  const max = Math.max(1, ...list.map(edge => edge.strength))
  return list
    .map(edge => ({ d: edge.d, strength: edge.strength / max }))
    .sort((p, q) => p.strength - q.strength)
}
