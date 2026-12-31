import {
  nextTick as next_tick,
  onMounted as on_mounted,
  onUnmounted as on_unmounted,
  shallowRef as shallow_ref,
  watch
} from 'vue'

export const OVERSCROLL = 1000
const EDGE = 1
const ANCHOR_SLACK = 0.5
const SIZE_SLACK = 0.01
const JUMP_TRIES = 12
const POOL_SHARE = 0.5

const frame = () =>
  new Promise(resolve => {
    requestAnimationFrame(resolve)
  })

/**
 * @typedef {{ start: number, end: number, top: number, bottom: number }} Row_range
 * @typedef {{ sizes: number[], measured: number[], top: number }} Row_snapshot
 * @typedef {'start' | 'center' | 'end'} Row_align
 */

/**
 * The first row whose bottom lies below `y`.
 * @param {Float64Array} offsets
 * @param {number} n
 * @param {number} y
 */
const index_at = (offsets, n, y) => {
  let low = 0
  let high = n
  while (low < high) {
    const mid = (low + high) >> 1
    if (offsets[mid + 1] <= y) low = mid + 1
    else high = mid
  }
  return low
}

/**
 * Take a size change above the screen into the unmeasured rows before the
 * drawn ones, so the screen holds still without a scroll write. Returns the
 * part taken.
 * @param {Float64Array} sizes
 * @param {Uint8Array} measured
 * @param {number} start
 * @param {number} shift
 */
const absorb = (sizes, measured, start, shift) => {
  let pool = 0
  for (let i = 0; i < start; i++) if (!measured[i]) pool += sizes[i]
  if (!pool) return 0
  const take =
    shift > 0 ? Math.min(shift, pool * POOL_SHARE) : Math.max(shift, -pool)
  const factor = (pool - take) / pool
  for (let i = 0; i < start; i++) if (!measured[i]) sizes[i] *= factor
  return take
}

/** @type {Record<Row_align, (top: number, size: number, view: number) => number>} */
const ALIGN = {
  start: top => top,
  center: (top, size, view) => top - (view - size) / 2,
  end: (top, size, view) => top + size - view
}

const INPUTS = ['wheel', 'touchstart', 'pointerdown']

/**
 * @param {Row_range} a
 * @param {Row_range} b
 */
const same_range = (a, b) =>
  a.start === b.start &&
  a.end === b.end &&
  a.top === b.top &&
  a.bottom === b.bottom

/**
 * @param {{ sizes: Float64Array, measured: Uint8Array }} table
 * @param {import('vue').Ref<HTMLElement | null>} scroller
 * @returns {Row_snapshot}
 */
const snapshot_of = (table, scroller) => ({
  sizes: Array.from(table.sizes),
  measured: Array.from(table.measured),
  top: scroller.value?.scrollTop ?? 0
})

/**
 * @param {{ sizes: Float64Array, offsets: Float64Array, sum: () => void }} table
 * @param {number} at
 * @param {number} view
 * @param {Partial<Row_range>} [keep]
 * @returns {Row_range}
 */
const range_in = (table, at, view, keep = {}) => {
  table.sum()
  const n = table.sizes.length
  const start =
    keep.start ??
    Math.min(index_at(table.offsets, n, Math.max(0, at - OVERSCROLL)), n)
  const end =
    keep.end ??
    Math.min(index_at(table.offsets, n, at + view + OVERSCROLL) + 1, n)
  return {
    start,
    end,
    top: table.offsets[start],
    bottom: table.offsets[n] - table.offsets[end]
  }
}

/**
 * Where the rows scroll: the page or their own box.
 * @param {import('vue').Ref<HTMLElement | null>} scroller
 * @param {boolean} page_mode
 */
const page_view = (scroller, page_mode) => {
  const root_top = () => {
    const box = scroller.value
    if (!box) return 0
    if (page_mode) return box.getBoundingClientRect().top + window.scrollY
    return 0
  }

  const scroll_top = () => {
    if (page_mode) return Math.max(0, window.scrollY - root_top())
    return scroller.value?.scrollTop ?? 0
  }

  const view_height = () => {
    if (page_mode) return window.innerHeight
    return scroller.value?.clientHeight ?? 0
  }

  /** @param {number} at */
  const write_scroll = at => {
    if (page_mode) window.scrollTo(0, root_top() + at)
    else if (scroller.value) scroller.value.scrollTop = at
  }

  return { root_top, scroll_top, view_height, write_scroll }
}

/**
 * Row heights, measured or estimated, and their running offsets.
 * @param {(index: number) => number} estimate
 */
const size_table = estimate => {
  const table = {
    sizes: new Float64Array(0),
    measured: new Uint8Array(0),
    offsets: new Float64Array(1),
    dirty: true
  }
  /** @param {number} n */
  const resize_to = n => {
    const keep = n >= table.sizes.length ? table.sizes.length : 0
    const old_sizes = table.sizes
    const old_measured = table.measured
    table.sizes = new Float64Array(n)
    table.measured = new Uint8Array(n)
    table.sizes.set(old_sizes.subarray(0, keep))
    table.measured.set(old_measured.subarray(0, keep))
    for (let i = keep; i < n; i++) table.sizes[i] = estimate(i)
    table.offsets = new Float64Array(n + 1)
    table.dirty = true
  }

  const sum = () => {
    if (!table.dirty) return
    for (let i = 0; i < table.sizes.length; i++)
      table.offsets[i + 1] = table.offsets[i] + table.sizes[i]
    table.dirty = false
  }

  /**
   * Store new row sizes; returns how far the rows above the anchor moved.
   * @param {ResizeObserverEntry[]} entries
   * @param {number} anchor
   */
  const measure = (entries, anchor) => {
    let shift = 0
    let changed = false
    for (const entry of entries) {
      const row = /** @type {HTMLElement} */ (entry.target)
      const index = Number(row.dataset.index)
      if (!row.isConnected || !(index < table.sizes.length)) continue
      table.measured[index] = 1
      const size = entry.borderBoxSize[0].blockSize
      const delta = size - table.sizes[index]
      if (Math.abs(delta) < SIZE_SLACK) continue
      table.sizes[index] = size
      changed = true
      if (index < anchor) shift += delta
    }
    if (changed) table.dirty = true
    return { shift, changed }
  }

  return Object.assign(table, { resize_to, sum, measure })
}

/**
 * Draw only the rows near the screen of one scroll box, after Pierre's
 * Virtualizer: native scroll, the screen plus overscroll, estimated heights
 * replaced by measured ones, and the first whole row held still when a row
 * above it changes size. Each drawn row is an element with `data-index`; the
 * caller fills the space above and below with `top` and `bottom`.
 * @param {import('vue').Ref<HTMLElement | null>} scroller
 * @param {{ count: () => number, estimate: (index: number) => number, from?: Row_snapshot, page?: boolean }} options
 */
export const use_row_window = (
  scroller,
  { count, estimate, from, page = false }
) => {
  /** @type {import('vue').ShallowRef<Row_range>} */
  const range = shallow_ref({ start: 0, end: 0, top: 0, bottom: 0 })
  const table = size_table(estimate)
  let queued = false
  let stuck = false
  let width = 0
  let jump = 0
  const page_mode = page && typeof window !== 'undefined'
  const { scroll_top, view_height, write_scroll } = page_view(
    scroller,
    page_mode
  )
  const { resize_to, sum, measure } = table

  /**
   * @param {number} at
   * @param {Partial<Row_range>} [keep]
   */
  const range_at = (at, keep) => range_in(table, at, view_height(), keep)

  /** @param {Row_range} next */
  const set_range = next => {
    if (!same_range(range.value, next)) range.value = next
  }

  const compute = () => {
    queued = false
    if (page_mode || scroller.value) set_range(range_at(scroll_top()))
  }

  const queue = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(compute)
  }

  const rows = new ResizeObserver(entries => {
    const box = scroller.value
    if (!box) return
    sum()
    const at = scroll_top()
    const first = index_at(table.offsets, table.sizes.length, at)
    const anchor = table.offsets[first] < at - ANCHOR_SLACK ? first + 1 : first
    const measured_now = measure(entries, anchor)
    if (!measured_now.changed) return
    let { shift } = measured_now
    const { start, end } = range.value
    if (!stuck && shift) {
      shift -= absorb(table.sizes, table.measured, start, shift)
      table.dirty = true
    }
    set_range(range_at(at, { start, end }))
    if (stuck) next_tick(() => write_scroll(table.offsets[table.sizes.length]))
    else if (shift) next_tick(() => write_scroll(at + shift))
    queue()
  })

  let observed = new Set()
  const observe = () => {
    const box = scroller.value
    if (!box) return
    const now = new Set(box.querySelectorAll('[data-index]'))
    for (const row of observed) if (!now.has(row)) rows.unobserve(row)
    for (const row of now) if (!observed.has(row)) rows.observe(row)
    observed = now
  }

  const box_size = new ResizeObserver(([entry]) => {
    const box = scroller.value
    if (!box) return
    const w = entry.contentRect.width
    if (width && w !== width) {
      const { start, end } = range.value
      for (let i = 0; i < table.measured.length; i++)
        if (i < start || i >= end) table.measured[i] = 0
    }
    width = w
    if (stuck) write_scroll(table.offsets[table.sizes.length])
    queue()
  })

  const on_scroll = () => {
    if (page_mode) {
      stuck = false
      queue()
      return
    }
    const box = scroller.value
    if (!box) return
    stuck = box.scrollHeight - box.clientHeight - box.scrollTop <= EDGE
    queue()
  }
  const on_input = () => jump++
  const on_resize = () => {
    if (page_mode) queue()
  }

  /**
   * @param {number} index
   * @param {Row_align} align
   */
  const place = (index, align) => {
    sum()
    const view = view_height()
    const want = ALIGN[align](table.offsets[index], table.sizes[index], view)
    return Math.max(0, Math.min(want, table.offsets[table.sizes.length] - view))
  }

  /**
   * One jump toward a row, then the next once its height is measured.
   * @param {number} row
   * @param {Row_align} align
   * @param {number} ticket
   * @param {number} tries
   * @returns {Promise<void>}
   */
  const jump_to = async (row, align, ticket, tries) => {
    const box = scroller.value
    if ((!box && !page_mode) || !tries || ticket !== jump) return
    const at = place(row, align)
    if (
      tries < JUMP_TRIES &&
      table.measured[row] &&
      Math.abs(scroll_top() - at) <= EDGE
    )
      return
    set_range(range_at(at))
    await next_tick()
    if (ticket !== jump) return
    write_scroll(at)
    stuck = row === table.sizes.length - 1 && align === 'end'
    await frame()
    return jump_to(row, align, ticket, tries - 1)
  }

  /**
   * Bring a row into view; heights not yet table.measured are corrected over a few
   * frames. A wheel, touch, or press from the reader stops it.
   * @param {number} index
   * @param {{ align?: Row_align }} [options]
   */
  const scroll_to_index = (index, { align = 'start' } = {}) => {
    if (!table.sizes.length) return Promise.resolve()
    const row = Math.max(0, Math.min(index, table.sizes.length - 1))
    return jump_to(row, align, ++jump, JUMP_TRIES)
  }

  const snapshot = () => snapshot_of(table, scroller)

  watch(count, n => {
    if (!page_mode && !scroller.value) return
    resize_to(n)
    set_range(range_at(scroll_top()))
    if (stuck) next_tick(() => write_scroll(table.offsets[table.sizes.length]))
  })
  watch(range, observe, { flush: 'post' })

  resize_to(count())
  const restore = from?.sizes.length === table.sizes.length
  if (restore) {
    table.sizes.set(from.sizes)
    table.measured.set(from.measured)
    table.dirty = true
  }
  set_range(range_at(restore ? from.top : 0))

  on_mounted(() => {
    const box = /** @type {HTMLElement} */ (scroller.value)
    if (!box) return
    if (!page_mode) box.style.overflowAnchor = 'none'
    if (restore) next_tick(() => write_scroll(from.top))
    else set_range(range_at(scroll_top()))
    const target = page_mode ? window : box
    for (const name of INPUTS)
      target.addEventListener(name, on_input, { passive: true })
    target.addEventListener('scroll', on_scroll, { passive: true })
    if (page_mode)
      window.addEventListener('resize', on_resize, { passive: true })
    box_size.observe(box)
  })
  on_unmounted(() => {
    rows.disconnect()
    box_size.disconnect()
    if (page_mode) {
      window.removeEventListener('resize', on_resize)
      for (const name of INPUTS) window.removeEventListener(name, on_input)
      window.removeEventListener('scroll', on_scroll)
    }
  })

  return { range, scroll_to_index, snapshot }
}
