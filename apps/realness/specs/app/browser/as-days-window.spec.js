import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { page } from 'vitest/browser'
import AsDays from '@/components/as-days.vue'

vi.mock('@/components/icon', () => ({
  default: { name: 'Icon', template: '<svg />' }
}))

vi.mock('@/utils/thoughts', () => ({
  thoughts_for_author: vi.fn(items => items),
  thought_feed_slots: vi.fn(thought => [thought])
}))

const author = '/+14151234356'
const DAY_MS = 24 * 60 * 60 * 1000
const DAY_START = Date.UTC(2024, 0, 15, 12)

const poster = day => ({
  id: `${author}/posters/${DAY_START - day * DAY_MS}`,
  type: 'posters'
})

const statement = day => ({
  id: `${author}/statements/${DAY_START - day * DAY_MS}`,
  type: 'statements',
  statement: 'A thought'
})

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))

const settle = async () => {
  let last = ''
  let still = 0
  for (let i = 0; i < 60; i++) {
    await frame()
    const articles = [
      ...document.querySelectorAll('section[data-days] [data-band]')
    ]
    const now = `${window.scrollY}:${document.documentElement.scrollHeight}:${articles.length}:${articles.map(a => a.getAttribute('data-index')).join(',')}`
    still = now === last ? still + 1 : 0
    if (still === 3) return
    last = now
  }
}

let wrapper

const open_feed = async (count, { text = false } = {}) => {
  wrapper = mount(AsDays, {
    props: {
      posters: text
        ? []
        : Array.from({ length: count }, (_, day) => poster(day)),
      statements: text
        ? Array.from({ length: count }, (_, day) => statement(day))
        : [],
      paginate: true,
      working: false,
      storytelling: false
    },
    slots: {
      default:
        '<template #default="{ day }"><i data-day-item>{{ day.length }}</i></template>'
    },
    attachTo: document.body
  })
  await settle()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  window.scrollTo(0, 0)
  document.body.innerHTML = ''
})

describe('feed of days, drawn near the screen', () => {
  it('draws only nearby days of two hundred', async () => {
    await open_feed(200)
    const bands = document.querySelectorAll('section[data-days] [data-band]')
    expect(bands.length).toBeGreaterThan(0)
    expect(bands.length).toBeLessThan(30)
  })

  it('draws days in the middle after scrolling there, with the screen covered', async () => {
    await open_feed(200)
    const at = (document.documentElement.scrollHeight - window.innerHeight) / 2
    window.scrollTo(0, at)
    await settle()
    const bands = document.querySelectorAll('section[data-days] [data-band]')
    expect(bands.length).toBeGreaterThan(0)
    expect(bands.length).toBeLessThan(30)
    const indexes = [...bands].map(a => Number(a.getAttribute('data-index')))
    expect(Math.min(...indexes)).toBeGreaterThan(20)
    expect(
      [...document.querySelectorAll('section[data-days] article')].some(a => {
        const box = a.getBoundingClientRect()
        return box.bottom > 0 && box.top < window.innerHeight
      })
    ).toBe(true)
  })

  it('lays text-only days side by side in one band', async () => {
    const width = window.innerWidth
    const height = window.innerHeight
    await page.viewport(1200, 800)
    try {
      await open_feed(12, { text: true })
      const band = [
        ...document.querySelectorAll('section[data-days] [data-band]')
      ].find(b => b.querySelectorAll(':scope > article').length > 1)
      expect(band).toBeDefined()
      const articles = [...band.querySelectorAll(':scope > article')]
      const tops = articles.map(a => Math.round(a.getBoundingClientRect().top))
      const lefts = articles.map(a =>
        Math.round(a.getBoundingClientRect().left)
      )
      expect(new Set(lefts).size).toBeGreaterThan(1)
      expect(new Set(tops).size).toBeLessThan(articles.length)
    } finally {
      await page.viewport(width, height)
    }
  })
})
