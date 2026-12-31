/**
 * A gain chart: what an optimization adds over a 1x baseline, the headroom it
 * left unused, and the cost that pushed back. Gray below 1x, color above it, a
 * dashed outline for unused headroom, and cost bars hanging from the top edge.
 * The `projects` skill's Promote section says when to use it.
 *
 * @typedef {{ label: string, times: number, used: number, cost: number }} Row
 *   `times` is work over the baseline; `used` is the share of the allowance
 *   spent, 0 when unknown; `cost` is dollars.
 * @typedef {{ itemid: string, title: string, name?: string, key?: [string, string, string, string], rows: Row[] }} Chart
 */

const WIDTH = 360
const GAP = 6
const UNIT = 55
const COST_HEIGHT = 56
const KEY_TOP = 26
const COST_TOP = 52
const LABEL = 12
const INSIDE = 9
const DATE_EVERY = 4
const KEY = /** @type {[string, string, string, string]} */ (['Claude', 'Harness', 'Unused', 'DeepSeek'])
const COLOR = {
  text: '#ecebe4',
  muted: '#a3a3a3',
  rule: '#525252',
  alone: '#525252',
  gain: '#74b9b9',
  latest: '#ed8b8b',
  cost: '#d9a066'
}

/** @param {number} n */
const fixed = n => Number(n.toFixed(1))

/** @param {string} words */
const escaped = words => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** @param {number} x @param {number} y @param {string} anchor @param {string} fill @param {string} words @param {number} [size] */
const text = (x, y, anchor, fill, words, size = LABEL) =>
  `  <text x="${fixed(x)}" y="${fixed(y)}" text-anchor="${anchor}" font-size="${size}" fill="${fill}">${escaped(words)}</text>`

/** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} rest */
const rect = (x, y, w, h, rest) =>
  `  <rect x="${fixed(x)}" y="${fixed(y)}" width="${fixed(w)}" height="${fixed(h)}" ${rest}/>`

/**
 * Unused allowance, in units of the work the baseline did that row.
 * @param {Row} row
 */
export const unused = row => (row.used > 0 ? (1 - row.used) / row.used : 0)

/**
 * @param {Chart} chart
 * @returns {string}
 */
export const gain_chart = ({ itemid, title, name = title, key = KEY, rows }) => {
  const bar = (WIDTH - GAP * (rows.length + 1)) / rows.length
  const x_of = i => GAP + i * (bar + GAP)
  const most_cost = Math.max(...rows.map(row => row.cost))
  const per_dollar = COST_HEIGHT / (most_cost || 1)
  const reach = Math.max(1, ...rows.map(row => row.times + unused(row)))
  const one_x = COST_TOP + COST_HEIGHT + LABEL * 2 + (reach - 1) * UNIT
  const floor = one_x + UNIT
  const height = floor + LABEL + GAP * 2
  const last = rows.length - 1
  const named = new Set([rows.findIndex(row => row.cost === most_cost), last - 1, last])

  const swatches = [
    [COLOR.alone, 'fill'],
    [COLOR.gain, 'fill'],
    [COLOR.muted, 'dash'],
    [COLOR.cost, 'fill']
  ].flatMap(([color, kind], i) => {
    const x = i * (WIDTH / 4)
    const swatch =
      kind === 'dash'
        ? rect(x + 0.5, KEY_TOP + 0.5, 8, 8, `fill="none" stroke="${color}" stroke-dasharray="2 2"`)
        : rect(x, KEY_TOP, 9, 9, `fill="${color}"`)
    return [swatch, text(x + 13, KEY_TOP + 9, 'start', COLOR.muted, key[i], 11)]
  })

  const bars = rows.flatMap((row, i) => {
    const x = x_of(i)
    const top = floor - row.times * UNIT
    const spent = row.cost * per_dollar
    const open = unused(row) * UNIT
    const center = x + bar / 2
    return [
      rect(x, COST_TOP, bar, spent, `fill="${COLOR.cost}"`),
      named.has(i) ? text(center, COST_TOP + spent - 5, 'middle', COLOR.text, `$${Math.round(row.cost)}`, INSIDE) : '',
      rect(x, Math.max(top, one_x), bar, floor - Math.max(top, one_x), `fill="${COLOR.alone}"`),
      top < one_x ? rect(x, top, bar, one_x - top, `fill="${i === last ? COLOR.latest : COLOR.gain}"`) : '',
      open > 1
        ? rect(
            x + 0.5,
            top - open + 0.5,
            bar - 1,
            open - 1,
            `fill="none" stroke="${COLOR.muted}" stroke-dasharray="2 2"`
          )
        : '',
      i >= last - 1 && top < one_x
        ? `  <text transform="translate(${fixed(center - 3)} ${fixed(top + 6)}) rotate(90)" font-size="${INSIDE}" fill="${COLOR.text}">${row.times.toFixed(2)}x</text>`
        : '',
      i % DATE_EVERY === 0 || i === last
        ? text(i === last ? x + bar : x, height - GAP, i === last ? 'end' : 'start', COLOR.muted, row.label)
        : ''
    ].filter(Boolean)
  })

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" itemid="${escaped(itemid)}" itemscope="" itemtype="https://schema.org/ImageObject" width="${WIDTH}" height="${fixed(height)}" viewBox="0 0 ${WIDTH} ${fixed(height)}" font-family="Lato, sans-serif" role="img" aria-label="${escaped(name)}">`,
    `  <title itemprop="name">${escaped(name)}</title>`,
    text(0, 16, 'start', COLOR.text, title, 13),
    ...swatches,
    `  <line x1="0" x2="${WIDTH}" y1="${COST_TOP}" y2="${COST_TOP}" stroke="${COLOR.rule}"/>`,
    `  <line x1="0" x2="${WIDTH}" y1="${fixed(one_x)}" y2="${fixed(one_x)}" stroke="${COLOR.rule}" stroke-dasharray="3 3"/>`,
    text(0, one_x - 4, 'start', COLOR.muted, '1x'),
    ...bars,
    '</svg>',
    ''
  ].join('\n')
}
