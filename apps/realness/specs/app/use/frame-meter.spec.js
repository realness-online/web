import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import {
  blame,
  fps_level,
  frame_stats,
  screen_rate,
  use_frame_meter,
  STRIP_SECONDS
} from '@/use/frame-meter'

describe('frame_stats', () => {
  it('counts frames slower than one and a half times the median as dropped', () => {
    const stats = frame_stats([...Array(58).fill(12.5), 40, 30])
    expect(stats.dropped).toBe(2)
    expect(stats.worst).toBe(40)
    expect(Math.round(stats.fps)).toBe(75)
    expect(stats.refresh).toBe(75)
  })

  it('reports nothing for no frames', () => {
    expect(frame_stats([])).toEqual({
      fps: 0,
      dropped: 0,
      worst: 0,
      refresh: 0
    })
  })
})

describe('screen_rate', () => {
  it('snaps a measured rate to the nearest common screen', () => {
    expect([98, 59.4, 117, 143, 81].map(screen_rate)).toEqual([
      100, 60, 120, 144, 75
    ])
  })
})

describe('fps_level', () => {
  it('is good from 24, a warning from 12, low below', () => {
    expect([24, 12, 11].map(fps_level)).toEqual(['good', 'warning', 'low'])
  })
})

describe('blame', () => {
  it('names the file of the longest script, without its extension', () => {
    const entry = {
      duration: 38.4,
      scripts: [
        { duration: 4, sourceURL: 'https://x/src/app/use/chat.js?v=1' },
        { duration: 30, sourceURL: 'https://x/src/app/utils/itemid.js?t=2' }
      ]
    }
    expect(blame(entry)).toEqual({ name: 'itemid', ms: 38 })
  })

  it('blames rendering when no script ran', () => {
    expect(blame({ duration: 51, scripts: [] })).toEqual({
      name: 'rendering',
      ms: 51
    })
  })
})

describe('use_frame_meter', () => {
  let frames
  let observed
  let now

  beforeEach(() => {
    frames = []
    now = 0
    vi.stubGlobal('requestAnimationFrame', callback => frames.push(callback))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal(
      'PerformanceObserver',
      Object.assign(
        function (callback) {
          observed = callback
          this.observe = vi.fn()
          this.disconnect = vi.fn()
        },
        { supportedEntryTypes: ['long-animation-frame'] }
      )
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  const run = (count, ms) => {
    for (let i = 0; i < count; i++) frames.shift()((now += ms))
  }

  const start = on_second => {
    let meter
    mount(
      defineComponent({
        setup: () => {
          meter = use_frame_meter(on_second)
          return () => h('p')
        }
      })
    )
    return meter
  }

  it('reports once a second and does no page work on a frame', () => {
    const on_second = vi.fn()
    const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    const query = vi.spyOn(document, 'querySelectorAll')
    start(on_second)
    run(80, 12.5)
    expect(on_second).not.toHaveBeenCalled()
    run(1, 12.5)
    expect(on_second).toHaveBeenCalledTimes(1)
    const [meter] = on_second.mock.calls[0]
    expect(Math.round(meter.seconds[0].fps)).toBe(80)
    expect(meter.top).toBe(75)
    expect(layout).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  })

  it('follows the screen when the window moves to a slower one', () => {
    const meter = start(() => {})
    run(1, 1)
    run(101, 10)
    expect(meter.top).toBe(100)
    run((STRIP_SECONDS + 1) * 60, 1000 / 60)
    expect(meter.top).toBe(60)
  })

  it('keeps the last thirty seconds', () => {
    const meter = start(() => {})
    run(1, 1)
    run(STRIP_SECONDS + 5, 1000)
    expect(meter.seconds).toHaveLength(STRIP_SECONDS)
  })

  it('pins the cause to the second that dropped', () => {
    const meter = start(() => {})
    run(1, 1)
    run(40, 12.5)
    observed({
      getEntries: () => [
        {
          duration: 38,
          scripts: [{ duration: 30, sourceURL: '/a/as-edges.vue' }]
        }
      ]
    })
    run(1, 38)
    run(40, 12.5)
    expect(meter.seconds[0].cause).toEqual({ name: 'as-edges', ms: 38 })
    run(80, 12.5)
    expect(meter.seconds.at(-1).cause).toBe(null)
  })
})
