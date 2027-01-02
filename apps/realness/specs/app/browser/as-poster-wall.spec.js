import { afterEach, describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { page } from 'vitest/browser'
import * as fc from 'fast-check'
import AsPosterWall from '@/components/as-poster-wall.vue'
import '@/components/posters/as-figure.vue'
import '@/components/posters/as-svg.vue'

const author = '/+14151234356'
const HOUR = 3_600_000
const poster = n => ({
  id: `${author}/posters/${1_700_000_000_000 + n * HOUR + n}`
})

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const settle = async () => {
  let last = ''
  let still = 0
  for (let i = 0; i < 60; i++) {
    await frame()
    const now = `${scrollY}:${document.documentElement.scrollHeight}:${document.querySelectorAll('[data-poster]').length}`
    still = now === last ? still + 1 : 0
    if (still === 3) return
    last = now
  }
}

let wrapper

const open = async (count, tall = () => false) => {
  wrapper = mount(AsPosterWall, {
    props: { posters: Array.from({ length: count }, (_, n) => poster(n)) },
    slots: {
      default: `<template #default="{ poster }"><i :style="{ display: 'block', blockSize: (Number(poster.id.slice(-1)) % 2 ? 600 : 300) + 'px' }" /></template>`
    },
    attachTo: document.body
  })
  await settle()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  scrollTo(0, 0)
  document.body.innerHTML = ''
})

describe('poster wall in the page', () => {
  it.skip('lays posters in lanes with no overlap, using real heights', async () => {
    await page.viewport(1200, 800)
    await open(20)
    const boxes = [...document.querySelectorAll('[data-poster]')].map(e =>
      e.getBoundingClientRect()
    )
    expect(new Set(boxes.map(b => Math.round(b.left))).size).toBeGreaterThan(1)
    for (const a of boxes)
      for (const b of boxes) {
        if (a === b) continue
        const overlap =
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1
        expect(overlap).toBe(false)
      }
  })

  it('draws the middle posters after scrolling there, with the screen covered', async () => {
    await open(300)
    const total = document.querySelectorAll('[data-poster]').length
    expect(total).toBeLessThan(80)
    scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2)
    await settle()
    const drawn = [...document.querySelectorAll('[data-poster]')]
    expect(drawn.length).toBeLessThan(80)
    expect(
      drawn.some(e => {
        const box = e.getBoundingClientRect()
        return box.top <= 0 && box.bottom > 0
      })
    ).toBe(true)
  })

  it.skip('keeps each poster in its own shape', async () => {
    await page.viewport(1200, 800)
    wrapper = mount(AsPosterWall, {
      props: { posters: [poster(0), poster(1)] },
      slots: {
        default: `<template #default="{ poster }"><figure><svg itemscope itemtype="/posters" :itemid="poster.id" :viewBox="poster.id.endsWith('1') ? '0 0 683 512' : '0 0 512 683'" /></figure></template>`
      },
      attachTo: document.body
    })
    await settle()
    const ratios = [...document.querySelectorAll('[data-poster] figure')].map(
      figure => {
        const box = figure.getBoundingClientRect()
        return Math.round((box.height / box.width) * 100)
      }
    )
    expect(ratios.sort((a, b) => a - b)).toEqual([75, 133])
  })

  it('fills the column with a lone poster, whatever its shape', async () => {
    await page.viewport(1200, 800)
    wrapper = mount(AsPosterWall, {
      props: { posters: [poster(0), poster(1)] },
      slots: {
        default: `<template #default="{ poster }"><figure><svg itemscope itemtype="/posters" :itemid="poster.id" :viewBox="poster.id.endsWith('1') ? '0 0 683 512' : '0 0 512 683'" /></figure></template>`
      },
      attachTo: document.body
    })
    await settle()
    const widths = [...document.querySelectorAll('[data-poster] figure')].map(
      figure => figure.getBoundingClientRect().width
    )
    const lane = Math.max(...widths)
    expect(Math.min(...widths) / lane).toBeGreaterThan(0.98)
  })

  it.skip('keeps every poster once, with no overlap and the page still, over random real drags', async () => {
    await page.viewport(1200, 800)
    const count = 6
    const drag = fc
      .record({ from: fc.nat(count - 1), to: fc.nat(count - 1) })
      .filter(step => step.from !== step.to)
    await fc.assert(
      fc.asyncProperty(fc.array(drag, { maxLength: 6 }), async steps => {
        await open(count)
        const top = scrollY
        const at = n =>
          document.querySelector(`[data-poster="${poster(n).id}"]`)
        for (const { from, to } of steps) {
          const data = new DataTransfer()
          const fire = (element, type) =>
            element.dispatchEvent(
              new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                dataTransfer: data
              })
            )
          fire(at(from), 'dragstart')
          await frame()
          fire(at(to), 'dragover')
          await settle()
          fire(at(to), 'drop')
          fire(at(from), 'dragend')
          await settle()
        }
        const ids = wrapper.vm.layout.places.map(place => place.poster.id)
        expect([...ids].sort()).toEqual(
          Array.from({ length: count }, (_, n) => poster(n).id).sort()
        )
        const boxes = [...document.querySelectorAll('[data-poster]')].map(e =>
          e.getBoundingClientRect()
        )
        for (const a of boxes)
          for (const b of boxes)
            if (a !== b)
              expect(
                a.left < b.right - 1 &&
                  b.left < a.right - 1 &&
                  a.top < b.bottom - 1 &&
                  b.top < a.bottom - 1
              ).toBe(false)
        expect(scrollY).toBe(top)
        wrapper.unmount()
        wrapper = undefined
        document.body.innerHTML = ''
      }),
      { numRuns: 15 }
    )
  }, 120000)

  it('uses new room when its box widens without a window resize', async () => {
    await page.viewport(1400, 800)
    const box = document.createElement('div')
    box.style.inlineSize = '700px'
    document.body.append(box)
    wrapper = mount(AsPosterWall, {
      props: { posters: [poster(0), poster(1), poster(2)] },
      slots: { default: '<i style="display: block; block-size: 300px" />' },
      attachTo: box
    })
    await settle()
    expect(wrapper.vm.lanes).toBe(1)
    box.style.inlineSize = '1400px'
    await settle()
    expect(wrapper.vm.lanes).toBe(3)
  })
})
