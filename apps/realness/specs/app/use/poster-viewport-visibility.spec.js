import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { defineComponent, h, ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { use_poster_viewport_visibility } from '@/use/poster-viewport-visibility'

const { mock_measure, mock_rect } = vi.hoisted(() => ({
  mock_measure: vi.fn(() => ({ intersecting: true, in_view: true })),
  mock_rect: vi.fn(() => ({ intersecting: true, in_view: true, full: true }))
}))

vi.mock('@/utils/intersection', () => ({
  INTERSECTION_THRESHOLDS: [0, 1],
  measure_visibility: (...args) => mock_measure(...args),
  measure_rect: (...args) => mock_rect(...args)
}))

const mounted = []
const observers = []

/** Runs the composable inside a component so lifecycle hooks are live. */
const with_setup = (element_ref, options) => {
  let result
  const wrapper = mount(
    defineComponent({
      setup() {
        result = use_poster_viewport_visibility(element_ref, options)
        return () => h('div')
      }
    })
  )
  mounted.push(wrapper)
  return { result, wrapper }
}

describe('@/use/poster-viewport-visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mock_measure.mockReturnValue({ intersecting: true, in_view: true })
    global.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    }
  })

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount())
    observers.length = 0
    vi.unstubAllGlobals()
  })

  it('follows the newest record when a fast scroll queues several', async () => {
    const el = document.createElement('div')
    const { result } = with_setup(ref(el))
    await nextTick()
    const observer = observers.at(-1)
    observer.callback([{ isIntersecting: true }, { isIntersecting: false }])
    expect(result.intersecting.value).toBe(false)
    observer.callback([{ isIntersecting: false }, { isIntersecting: true }])
    expect(result.intersecting.value).toBe(true)
  })

  it('starts hidden before anything is measured', () => {
    const { result } = with_setup(ref(null))

    expect(result.intersecting.value).toBe(false)
    expect(result.in_view.value).toBe(false)
  })

  it('measures an element when synced', () => {
    const el = document.createElement('div')
    mock_measure.mockReturnValue({ intersecting: true, in_view: false })
    const { result } = with_setup(ref(el))

    result.sync()

    expect(mock_measure).toHaveBeenCalledWith(el)
    expect(result.intersecting.value).toBe(true)
    expect(result.in_view.value).toBe(false)
  })

  it('clears both flags when the element goes away', () => {
    const el = document.createElement('div')
    const element_ref = ref(el)
    const { result } = with_setup(element_ref)
    result.sync()
    expect(result.intersecting.value).toBe(true)

    element_ref.value = null
    result.sync()

    expect(result.intersecting.value).toBe(false)
    expect(result.in_view.value).toBe(false)
  })

  it('forces intersecting when the caller asks for it', async () => {
    const force = ref(false)
    const { result } = with_setup(ref(null), { force_intersecting: force })

    expect(result.intersecting.value).toBe(false)
    force.value = true
    await nextTick()

    expect(result.intersecting.value).toBe(true)
  })

  it('never un-forces once intersecting is forced', async () => {
    const force = ref(true)
    const { result } = with_setup(ref(null), { force_intersecting: force })
    expect(result.intersecting.value).toBe(true)

    force.value = false
    await nextTick()

    expect(result.intersecting.value).toBe(true)
  })

  it('reads visibility from the observer entry without measuring', async () => {
    const el = document.createElement('div')
    const { result } = with_setup(ref(el))
    await nextTick()
    const rect = { top: 0, left: 0, width: 10, height: 10 }
    mock_rect.mockReturnValue({
      intersecting: true,
      in_view: true,
      full: false
    })

    observers
      .at(-1)
      .callback([{ isIntersecting: true, boundingClientRect: rect }])

    expect(mock_rect).toHaveBeenCalledWith(rect)
    expect(mock_measure).not.toHaveBeenCalled()
    expect(result.in_view.value).toBe(true)
    expect(result.attending.value).toBe(false)
  })

  it('does not measure on scroll', async () => {
    const el = document.createElement('div')
    const frames = []
    vi.stubGlobal('requestAnimationFrame', callback => {
      frames.push(callback)
      return frames.length
    })
    const { result } = with_setup(ref(el))
    result.sync()
    mock_measure.mockClear()

    window.dispatchEvent(new Event('scroll'))
    frames.forEach(frame => frame())

    expect(mock_measure).not.toHaveBeenCalled()
  })
})
