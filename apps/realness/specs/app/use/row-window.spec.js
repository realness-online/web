import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { defineComponent, h, ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { use_row_window } from '@/use/row-window'

const observers = []
const frames = []

const flush_frames = () => {
  while (frames.length) frames.shift()()
}

const box_of = ({ scroll_height = 10_000, client_height = 500 } = {}) => {
  const box = document.createElement('div')
  Object.defineProperty(box, 'clientHeight', { value: client_height })
  Object.defineProperty(box, 'scrollHeight', { value: scroll_height })
  document.body.append(box)
  return box
}

const open = (options, box = box_of()) => {
  const scroller = ref(box)
  let result
  const wrapper = mount(
    defineComponent({
      setup() {
        result = use_row_window(scroller, options)
        return () => h('i')
      }
    })
  )
  return { result, wrapper, box, scroller }
}

const row = (index, size) => {
  const el = document.createElement('div')
  el.dataset.index = String(index)
  document.body.append(el)
  return { target: el, borderBoxSize: [{ blockSize: size }] }
}

describe('@/use/row-window', () => {
  beforeEach(() => {
    observers.length = 0
    frames.length = 0
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback) {
          this.callback = callback
          observers.push(this)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    vi.stubGlobal('requestAnimationFrame', callback => {
      frames.push(callback)
      return frames.length
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('draws the rows near the top and leaves the rest as space', () => {
    const { result } = open({ count: () => 100, estimate: () => 100 })
    const { start, end, top, bottom } = result.range.value
    expect(start).toBe(0)
    expect(top).toBe(0)
    expect(end).toBeGreaterThan(10)
    expect(end).toBeLessThan(100)
    expect(bottom).toBe((100 - end) * 100)
  })

  it('follows the scroll position', () => {
    const { result, box } = open({ count: () => 100, estimate: () => 100 })
    box.scrollTop = 5000
    box.dispatchEvent(new Event('scroll'))
    flush_frames()
    expect(result.range.value.start).toBe(40)
    expect(result.range.value.top).toBe(4000)
  })

  it('grows when rows are added', async () => {
    const count = ref(2)
    const { result } = open({ count: () => count.value, estimate: () => 50 })
    expect(result.range.value.end).toBe(2)
    count.value = 4
    await nextTick()
    expect(result.range.value.end).toBe(4)
  })

  it('keeps measured sizes and moves the space below', () => {
    const { result } = open({ count: () => 100, estimate: () => 100 })
    const [rows] = observers
    rows.callback([row(0, 300), row(1, 100)])
    flush_frames()
    expect(result.snapshot().sizes[0]).toBe(300)
    expect(result.snapshot().measured.slice(0, 2)).toEqual([1, 1])
  })

  it('ignores rows that left the page', () => {
    const { result } = open({ count: () => 10, estimate: () => 100 })
    const gone = row(0, 400)
    gone.target.remove()
    observers[0].callback([gone])
    expect(result.snapshot().sizes[0]).toBe(100)
  })

  it('holds the screen still when a row above it grows', async () => {
    const { result, box } = open({ count: () => 100, estimate: () => 100 })
    box.scrollTop = 5000
    box.dispatchEvent(new Event('scroll'))
    flush_frames()
    observers[0].callback([row(45, 300)])
    await nextTick()
    const sizes = result.snapshot().sizes
    const above = sizes.slice(0, 46).reduce((a, b) => a + b, 0)
    expect(sizes[45]).toBe(300)
    expect(above).toBeCloseTo(4600)
    expect(box.scrollTop).toBe(5000)
  })

  it('starts from a snapshot of the same length', () => {
    const from = {
      sizes: Array(5).fill(30),
      measured: Array(5).fill(1),
      top: 0
    }
    const { result } = open({ count: () => 5, estimate: () => 100, from })
    expect(result.snapshot().sizes).toEqual(from.sizes)
    expect(result.range.value.bottom).toBe(0)
  })

  it('forgets measured sizes off screen when the width changes', () => {
    const { result } = open({ count: () => 100, estimate: () => 100 })
    const box_size = observers[1]
    observers[0].callback([row(90, 200)])
    box_size.callback([{ contentRect: { width: 400 } }])
    box_size.callback([{ contentRect: { width: 600 } }])
    expect(result.snapshot().measured[90]).toBe(0)
  })

  it('scrolls to a row and stops when the reader takes over', async () => {
    const { result, box } = open({ count: () => 100, estimate: () => 100 })
    const going = result.scroll_to_index(50, { align: 'center' })
    await nextTick()
    expect(box.scrollTop).toBe(5000 - 200)
    box.dispatchEvent(new Event('wheel'))
    flush_frames()
    await going
    expect(result.range.value.start).toBeLessThanOrEqual(50)
  })

  it('scrolls to nothing in an empty list', async () => {
    const { result } = open({ count: () => 0, estimate: () => 100 })
    await expect(result.scroll_to_index(3)).resolves.toBeUndefined()
  })

  it('follows the window in page mode', () => {
    vi.stubGlobal('innerHeight', 800)
    const { result } = open({
      count: () => 100,
      estimate: () => 100,
      page: true
    })
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    flush_frames()
    expect(result.range.value.start).toBe(0)
    expect(result.range.value.end).toBeGreaterThan(17)
  })
})
