import { as_contours } from '@/utils/path-morph'

export const LAYERS = /** @type {const} */ ([
  'sediment',
  'sand',
  'gravel',
  'rocks',
  'boulders'
])

/**
 * @param {Element} cutout
 * @returns {number}
 */
export const cutout_area = cutout => {
  let total = 0
  for (const { start, cubics } of as_contours(cutout.getAttribute('d') || '')) {
    let [x, y] = start
    for (const cubic of cubics) {
      const [, , , , end_x, end_y] = cubic
      total += x * end_y - end_x * y
      x = end_x
      y = end_y
    }
  }
  return Math.abs(total) / 2
}

/**
 * Largest cells first; each layer covers an equal share of the area left.
 * @param {Element[]} list
 * @returns {Record<typeof LAYERS[number], Element[]>}
 */
export const layer_by_size = list => {
  const rest = list
    .map(cutout => ({ cutout, area: cutout_area(cutout) }))
    .sort((a, b) => b.area - a.area)
  /** @type {Record<typeof LAYERS[number], Element[]>} */
  const layers = {
    sediment: [],
    sand: [],
    gravel: [],
    rocks: [],
    boulders: []
  }
  for (let left = LAYERS.length; left > 0; left--) {
    const target = rest.reduce((sum, cell) => sum + cell.area, 0) / left
    const layer = layers[LAYERS[left - 1]]
    let run = 0
    while (rest.length && (run < target || !layer.length)) {
      const cell = /** @type {typeof rest[number]} */ (rest.shift())
      layer.unshift(cell.cutout)
      run += cell.area
    }
  }
  return layers
}
