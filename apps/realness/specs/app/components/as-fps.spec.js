import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import as_fps from '@/components/as-fps'
import {
  BASE_DURATION,
  ANIMATION_SPEED_MULTIPLIERS
} from '@/utils/animation-config'

const { prefs, meter } = vi.hoisted(() => {
  const watchable = value => ({ value, __v_isRef: true })
  return {
    prefs: {
      animate: watchable(false),
      animation_speed: watchable('stroll'),
      aspect_ratio_mode: watchable('auto'),
      drama_front: watchable(false),
      drama_back: watchable(false)
    },
    meter: { show: null }
  }
})

vi.mock('@/use/frame-meter', async real => ({
  ...(await real()),
  use_frame_meter: show => {
    meter.show = show
    return { seconds: [], top: 0 }
  }
}))

vi.mock('@/utils/preference', () => prefs)

const smooth = fps => ({
  fps,
  dropped: 0,
  worst: 8.4,
  refresh: 120,
  cause: null
})

describe('@/components/as-fps.vue', () => {
  let wrapper
  let pen
  let seen

  beforeEach(() => {
    prefs.animate.value = false
    prefs.animation_speed.value = 'stroll'
    prefs.aspect_ratio_mode.value = 'auto'
    seen = new Set()
    pen = { clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '' }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen)
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback) {
          this.callback = callback
        }
        observe(target) {
          if (target.dataset.shown !== undefined)
            this.callback([{ target, isIntersecting: true }])
          seen.add(target)
        }
        disconnect() {}
      }
    )
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  afterEach(() => {
    wrapper?.unmount()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  const mount_comp = () => {
    wrapper = mount(as_fps, { attachTo: document.body })
    return wrapper
  }

  const second = (seconds, top = 120) => meter.show({ seconds, top })

  describe('frame rate', () => {
    it('shows frames per second, three digits wide', () => {
      const comp = mount_comp()
      const number = comp.find('output[data-fps] > span').element
      expect(comp.find('output[data-fps]').text()).toBe('0 fps')
      second([smooth(60)], 120)
      expect(number.textContent).toBe(' 60')
      second([smooth(9)], 120)
      expect(number.textContent).toBe('  9')
      second([smooth(60)], 60)
      expect(number.textContent).toBe(' 60')
    })

    it('holds at the screen rate from 97 percent, a dropped frame or two included', () => {
      const comp = mount_comp()
      const number = comp.find('output[data-fps] > span').element
      const fill = comp.find('span[data-bar] > span').element
      second([{ ...smooth(117), dropped: 2 }], 120)
      expect(number.textContent).toBe('120')
      expect(fill.style.transform).toBe('scaleX(1.00)')
      second([{ ...smooth(115), dropped: 4 }], 120)
      expect(number.textContent).toBe('115')
    })

    it('colors by level without touching the panel style', () => {
      const comp = mount_comp()
      const number = comp.find('output[data-fps] > span').element
      const style = comp.find('aside').attributes('style')
      second([smooth(18)])
      expect(number.dataset.level).toBe('warning')
      second([smooth(8)])
      expect(number.dataset.level).toBe('low')
      second([smooth(30)])
      expect(number.dataset.level).toBe('good')
      expect(comp.find('aside').attributes('style')).toBe(style)
    })

    it('fills the bar against the display top rate', () => {
      const fill = mount_comp().find('span[data-bar] > span').element
      second([smooth(60)], 120)
      expect(fill.style.transform).toBe('scaleX(0.50)')
    })

    it('leaves the page alone when a number holds still', () => {
      const comp = mount_comp()
      const fill = comp.find('span[data-bar] > span').element
      const number = comp.find('output[data-fps] > span').element
      second([smooth(60)], 120)
      fill.style.transform = 'scaleX(0.4)'
      const text = vi.spyOn(number, 'textContent', 'set')
      second([smooth(60)], 120)
      expect(fill.style.transform).toBe('scaleX(0.4)')
      expect(text).not.toHaveBeenCalled()
    })

    it('updates without a Vue redraw', async () => {
      const comp = mount_comp()
      const render = vi.spyOn(comp.vm.$, 'render')
      second([smooth(60)])
      second([
        { fps: 50, dropped: 2, worst: 30, cause: { name: 'itemid', ms: 30 } }
      ])
      await nextTick()
      expect(render).not.toHaveBeenCalled()
    })
  })

  describe('strip', () => {
    it('names the cause for three seconds, then clears', () => {
      const cause = mount_comp().find('output[data-cause]').element
      const drop = {
        ...smooth(100),
        dropped: 1,
        worst: 30,
        cause: { name: 'itemid', ms: 30 }
      }
      second([drop, smooth(120), smooth(120)])
      expect(cause.hidden).toBe(false)
      second([drop, smooth(120), smooth(120), smooth(120)])
      expect(cause.hidden).toBe(true)
    })

    it('draws nothing again while every second is smooth', () => {
      mount_comp()
      second([smooth(120)])
      second([smooth(120), smooth(119)])
      second([smooth(120), smooth(119), smooth(117)])
      expect(pen.clearRect).toHaveBeenCalledTimes(1)
    })

    it('draws thirty bars, red for a drop', () => {
      const colors_of = { '--gravel': 'gray', '--emphasis': 'red' }
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({
        getPropertyValue: name => colors_of[name]
      })
      mount_comp()
      const colors = []
      Object.defineProperty(pen, 'fillStyle', { set: c => colors.push(c) })
      second([smooth(120), { ...smooth(110), dropped: 2, worst: 30 }])
      expect(pen.fillRect).toHaveBeenCalledTimes(30)
      expect(colors.at(-1)).toBe('red')
      expect(new Set(colors.slice(0, -1))).toEqual(new Set(['gray']))
    })

    it('names the last cause, and lists each drop on hover', async () => {
      const comp = mount_comp()
      const cause = comp.find('output[data-cause]').element
      second([smooth(120)])
      expect(cause.hidden).toBe(true)
      second([
        {
          fps: 110,
          dropped: 2,
          worst: 30.4,
          cause: { name: 'itemid', ms: 30 }
        },
        smooth(120)
      ])
      expect(cause.hidden).toBe(false)
      expect(cause.textContent).toBe('itemid')
      await comp.find('canvas').trigger('pointerenter')
      expect(comp.find('canvas').element.title).toBe(
        '1 s ago: 2 dropped, worst 30 ms, itemid'
      )
    })
  })

  describe('animation bar', () => {
    const poster = (time, shown) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('itemtype', 'https://schema.org/VisualArtwork')
      svg.setAttribute('data-animate', '')
      if (shown) svg.dataset.shown = ''
      svg.getCurrentTime = () => time
      document.body.appendChild(svg)
      return svg
    }

    it('syncs a CSS animation to the poster on screen, once', () => {
      const layout = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      poster(0, false)
      poster(45, true)
      const { style } = mount_comp().find('span[data-animation] > span').element
      second([smooth(120)])
      expect(style.animationDuration).toBe('90s')
      expect(style.animationDelay).toBe('-45.00s')
      style.animationDelay = '-1s'
      second([smooth(120)])
      expect(style.animationDelay).toBe('-1s')
      expect(seen.size).toBe(2)
      expect(layout).not.toHaveBeenCalled()
    })

    it('stops with no poster', () => {
      const { style } = mount_comp().find('span[data-animation] > span').element
      second([smooth(120)])
      expect(style.animationName).toBe('none')
    })
  })

  describe('settings', () => {
    it('shows off, or the speed', () => {
      expect(mount_comp().find('output[data-animation]').text()).toBe('off')
      wrapper.unmount()
      prefs.animate.value = true
      prefs.animation_speed.value = 'drift'
      expect(mount_comp().find('output[data-animation]').text()).toBe('drift')
    })

    it('shows the aspect, auto by default', () => {
      prefs.aspect_ratio_mode.value = ''
      expect(mount_comp().find('output[data-aspect]').text()).toBe('auto')
    })

    it('scales the cycle by the speed', () => {
      prefs.animation_speed.value = 'sprint'
      expect(mount_comp().vm.max_cycle_time).toBe(
        BASE_DURATION * ANIMATION_SPEED_MULTIPLIERS.sprint
      )
    })
  })
})
