import { describe, it, expect, vi } from 'vite-plus/test'
import {
  INTERSECTION_THRESHOLDS,
  intersection_ratio,
  is_ratio_visible_enough,
  axis_visibility,
  measure_visible_enough,
  measure_visibility
} from '@/utils/intersection'

/** @param {Partial<DOMRectReadOnly>} overrides */
const rect = overrides => ({
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 400,
  bottom: 300,
  width: 400,
  height: 300,
  ...overrides
})

describe('@/utils/intersection', () => {
  it('exports 101 thresholds', () => {
    expect(INTERSECTION_THRESHOLDS).toHaveLength(101)
    expect(INTERSECTION_THRESHOLDS.at(-1)).toBe(1)
  })

  it('returns true when a tall element fills the viewport height', () => {
    const root = rect({ right: 800, bottom: 600, width: 800, height: 600 })
    const tall = rect({ right: 400, bottom: 1500, height: 1500 })

    expect(
      is_ratio_visible_enough(intersection_ratio(tall, root), tall, root)
    ).toBe(true)
  })

  it('returns false when less than a third of a tall element is visible', () => {
    const root = rect({ right: 800, bottom: 600, width: 800, height: 600 })
    const partial = rect({
      top: 500,
      bottom: 2000,
      y: 500,
      height: 1500
    })

    expect(
      is_ratio_visible_enough(intersection_ratio(partial, root), partial, root)
    ).toBe(false)
  })

  it('returns true once a third of what can fit is visible', () => {
    const root = rect({ right: 800, bottom: 600, width: 800, height: 600 })
    const third = rect({
      top: 400,
      bottom: 1900,
      y: 400,
      height: 1500
    })

    expect(
      is_ratio_visible_enough(intersection_ratio(third, root), third, root)
    ).toBe(true)
  })

  it('measure_visible_enough returns false without an element', () => {
    expect(measure_visible_enough(null)).toBe(false)
  })

  it('axis_visibility normalizes by what can fit in the root', () => {
    expect(axis_visibility(390, 512, 390)).toBe(1)
    expect(axis_visibility(200, 300, 390)).toBe(200 / 300)
    expect(axis_visibility(350, 512, 390)).toBe(350 / 390)
    expect(axis_visibility(0, 512, 390)).toBe(0)
  })

  it('measure_visibility reports intersecting and in_view from geometry', () => {
    const root = rect({ right: 800, bottom: 600, width: 800, height: 600 })
    const tall = rect({ right: 400, bottom: 1500, height: 1500 })
    const offscreen = rect({ top: 700, bottom: 1000, y: 700, height: 300 })

    vi.stubGlobal('innerWidth', root.width)
    vi.stubGlobal('innerHeight', root.height)

    /** @param {Partial<DOMRectReadOnly>} bounds */
    const element = bounds => ({
      getBoundingClientRect: () => rect(bounds)
    })

    expect(measure_visibility(null)).toEqual({
      intersecting: false,
      in_view: false,
      full: false
    })
    expect(measure_visibility(element(tall))).toEqual({
      intersecting: true,
      in_view: true,
      full: true
    })
    expect(measure_visibility(element(offscreen))).toEqual({
      intersecting: false,
      in_view: false,
      full: false
    })
  })

  it('measure_visibility calls a poster full only when none of it is cut off', () => {
    vi.stubGlobal('innerWidth', 800)
    vi.stubGlobal('innerHeight', 600)
    /** @param {Partial<DOMRectReadOnly>} bounds */
    const element = bounds => ({
      getBoundingClientRect: () => rect(bounds)
    })
    const inside = {
      left: 200,
      right: 600,
      top: 100,
      bottom: 500,
      y: 100,
      height: 400
    }
    const cut_off = {
      left: 200,
      right: 600,
      top: 300,
      bottom: 700,
      y: 300,
      height: 400
    }

    expect(measure_visibility(element(inside)).full).toBe(true)
    expect(measure_visibility(element(cut_off))).toMatchObject({
      in_view: true,
      full: false
    })
  })
})
