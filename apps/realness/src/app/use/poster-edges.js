/**
 * @typedef {import('@/utils/close-edges').Cell} Cell
 * @typedef {import('@/utils/close-edges').Edge} Edge
 */

/** @type {Worker | null} */
let worker = null
let request_id = 0

const edges_worker = () => {
  if (!worker) worker = new Worker('/vector.worker.js')
  return worker
}

/**
 * Read the cells out of the poster's layer symbols.
 * @param {string[]} fragments
 * @returns {Cell[]}
 */
export const cells_of = fragments =>
  fragments.flatMap(fragment =>
    [
      ...(document
        .getElementById(fragment.slice(1))
        ?.querySelectorAll('path[fill]') || [])
    ]
      .map(path => ({
        fill: path.getAttribute('fill') || '',
        d: path.getAttribute('d') || ''
      }))
      .filter(cell => /^#[0-9a-f]{6}$/i.test(cell.fill) && cell.d)
  )

/**
 * Find the close edges in the vector worker.
 * @param {Cell[]} cells
 * @returns {Promise<Edge[]>}
 */
/**
 * Edges already found, by the layer fragments they came from, so a poster
 * drawn again starts its Edges at once.
 * @type {Map<string, import('@/utils/close-edges').Edge[]>}
 */
export const found_edges = new Map()

export const find_edges = cells =>
  new Promise((resolve, reject) => {
    const w = edges_worker()
    request_id += 1
    const id = request_id
    /** @param {MessageEvent} event */
    const on_message = event => {
      if (event.data?.id !== id) return
      w.removeEventListener('message', on_message)
      if (event.data.error) reject(new Error(event.data.error))
      else resolve(event.data.edges)
    }
    w.addEventListener('message', on_message)
    w.postMessage({ id, route: 'close:edges', cells })
  })
