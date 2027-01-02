import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import AsPosterWall from '@/components/as-poster-wall.vue'

vi.mock('@/utils/thoughts', () => ({
  thoughts_for_author: items => {
    const by = new Map()
    for (const item of items) {
      const key = item.thought ?? item.id
      by.set(key, [...(by.get(key) ?? []), item])
    }
    return [...by.values()].map(group => ({
      posters: group.filter(item => item.id.includes('/posters/')),
      statements: []
    }))
  }
}))

const author = '/+14151234356'
const poster = n => ({ id: `${author}/posters/${1_700_000_000_000 + n}` })

const open = count =>
  mount(AsPosterWall, {
    props: { posters: Array.from({ length: count }, (_, n) => poster(n)) },
    slots: {
      default:
        '<template #default="{ poster }"><i>{{ poster.id }}</i></template>'
    }
  })

describe('poster wall', () => {
  it('puts the newest poster first', () => {
    const wall = open(3)
    expect(wall.vm.layout.places[0].poster.id).toBe(poster(2).id)
  })

  it('moves a dropped poster to where it lands, until reload', async () => {
    const wall = open(3)
    const ids = () => wall.vm.layout.places.map(place => place.poster.id)
    const at = id => wall.find(`[data-poster="${id}"]`)
    await at(poster(0).id).trigger('dragstart')
    await at(poster(2).id).trigger('dragover')
    expect(ids()).toEqual([poster(0).id, poster(2).id, poster(1).id])
    await at(poster(0).id).trigger('drop')
    expect(ids()).toEqual([poster(0).id, poster(2).id, poster(1).id])
  })

  it('holds still while the posters slide, so the wall cannot bounce', async () => {
    const wall = open(3)
    const ids = () => wall.vm.layout.places.map(place => place.poster.id)
    const at = id => wall.find(`[data-poster="${id}"]`)
    await at(poster(0).id).trigger('dragstart')
    await at(poster(2).id).trigger('dragover')
    const moved = ids()
    await at(poster(1).id).trigger('dragover')
    expect(ids()).toEqual(moved)
  })

  it('puts the poster back when the drag is let go off the wall', async () => {
    const wall = open(3)
    const ids = () => wall.vm.layout.places.map(place => place.poster.id)
    const at = id => wall.find(`[data-poster="${id}"]`)
    const before = ids()
    await at(poster(0).id).trigger('dragstart')
    await at(poster(2).id).trigger('dragover')
    await at(poster(0).id).trigger('dragend')
    expect(ids()).toEqual(before)
  })

  it('puts each pair in the shortest lane', () => {
    const wall = open(6)
    const lanes = wall.vm.lanes
    const tops = wall.vm.layout.places.filter(place => place.top === 0)
    expect(new Set(tops.map(place => place.lane)).size).toBe(Math.min(lanes, 3))
  })

  it('draws only posters near the screen of two hundred', () => {
    const wall = open(200)
    const drawn = wall.findAll('[data-poster]')
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.length).toBeLessThan(60)
  })

  describe('stacked', () => {
    const thought = (n, name) => ({ ...poster(n), thought: name })
    const stacked = () =>
      mount(AsPosterWall, {
        props: {
          posters: [
            thought(0, 'a'),
            thought(1, 'a'),
            thought(2, 'a'),
            poster(3)
          ]
        },
        slots: { default: '<i />' }
      })

    it('shows each thought as one stack of its posters', () => {
      const places = stacked().vm.layout.places
      expect(places).toHaveLength(2)
      const stack = places.find(place => place.stack)
      expect(stack?.stack).toBe(3)
      expect(stack?.poster.id).toBe(poster(0).id)
    })

    it('pairs tall posters side by side, as the plain wall does', () => {
      const places = stacked().vm.layout.places
      expect(places.every(place => place.paired)).toBe(true)
      expect(new Set(places.map(place => place.lane)).size).toBe(1)
    })

    it('shapes a stack like its first poster once it loads', async () => {
      const wall = mount(AsPosterWall, {
        props: { posters: [thought(0, 'a'), thought(1, 'a')] },
        slots: { default: '<svg viewBox="0 0 100 200" />' }
      })
      await nextTick()
      const [place] = wall.vm.layout.places
      expect(place.height / place.width).toBeCloseTo(2)
    })

    it('stacks an opened thought again on Shift-click', async () => {
      const wall = stacked()
      await wall.find('[data-stack]').trigger('click')
      await wall
        .find(`[data-poster="${poster(1).id}"]`)
        .trigger('click', { shiftKey: true })
      expect(wall.vm.layout.places).toHaveLength(2)
      expect(wall.find('[data-stack]').exists()).toBe(true)
    })

    it('cuts a stack into five slices at most', () => {
      const wall = mount(AsPosterWall, {
        props: {
          posters: Array.from({ length: 8 }, (_, n) => thought(n, 'a'))
        },
        slots: { default: '<i />' }
      })
      expect(wall.findAll('[data-split] > div')).toHaveLength(5)
      expect(wall.vm.layout.places[0].stack).toBe(8)
    })

    it('splits a stack into one column per poster', () => {
      const wall = stacked()
      expect(wall.findAll('[data-split] > div')).toHaveLength(3)
    })

    it('tells stacked posters to hold still until opened', async () => {
      const wall = mount(AsPosterWall, {
        props: {
          posters: [thought(0, 'a'), thought(1, 'a')]
        },
        slots: {
          default:
            '<template #default="{ stacked }"><i :data-still="stacked" /></template>'
        }
      })
      const still = () => wall.findAll('[data-split] i[data-still="true"]')
      expect(still()).toHaveLength(2)
      await wall.find('[data-stack]').trigger('click')
      expect(wall.findAll('i[data-still="true"]')).toHaveLength(0)
    })

    it('moves once across the posters of an opened thought', async () => {
      const wall = stacked()
      const ids = () => wall.vm.layout.places.map(place => place.poster.id)
      const at = id => wall.find(`[data-poster="${id}"]`)
      const now = vi.spyOn(performance, 'now').mockReturnValue(0)
      await wall.find('[data-stack]').trigger('click')
      await at(poster(3).id).trigger('dragstart')
      await at(poster(0).id).trigger('dragover')
      const moved = ids()
      now.mockReturnValue(1000)
      await at(poster(1).id).trigger('dragover')
      expect(ids()).toEqual(moved)
      now.mockRestore()
    })

    it('opens a clicked stack all the way', async () => {
      const wall = stacked()
      await wall.find('[data-stack]').trigger('click')
      const places = wall.vm.layout.places
      expect(places).toHaveLength(4)
      expect(places.some(place => place.stack)).toBe(false)
      expect(wall.find('[data-stack]').exists()).toBe(false)
    })
  })

  it('opens before the statements arrive', () => {
    const wall = mount(AsPosterWall, {
      props: { posters: [poster(0)], statements: null },
      slots: { default: '<i />' }
    })
    expect(wall.vm.layout.places).toHaveLength(1)
  })

  describe('measured shapes', () => {
    const observers = []
    const stub = () => {
      observers.length = 0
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
    }
    const report = (wall, id, inline, block) => {
      const target = wall.find(`[data-poster="${id}"]`).element
      for (const observer of observers)
        observer.callback([
          { target, borderBoxSize: [{ inlineSize: inline, blockSize: block }] }
        ])
    }

    afterEach(() => vi.unstubAllGlobals())

    it('waits for a poster to load before it reads the shape', async () => {
      stub()
      const wall = mount(AsPosterWall, {
        props: { posters: [poster(0)] },
        slots: { default: '<svg viewBox="0 0 16 16" />' }
      })
      report(wall, poster(0).id, 300, 300)
      await nextTick()
      expect(wall.vm.layout.places[0].height).not.toBe(
        wall.vm.layout.places[0].width
      )
    })

    it('fills the column with a measured portrait poster at its shape', async () => {
      stub()
      const wall = open(1)
      const guess = wall.vm.layout.places[0]
      report(wall, poster(0).id, 300, 400)
      await nextTick()
      const [place] = wall.vm.layout.places
      expect(place.width).toBe(guess.width)
      expect(place.height / place.width).toBeCloseTo(4 / 3)
      expect(place.left).toBe(0)
    })

    it('skips a report with no size or the same shape', async () => {
      stub()
      const wall = open(1)
      report(wall, poster(0).id, 400, 300)
      await nextTick()
      const before = wall.vm.layout
      report(wall, poster(0).id, 400, 300)
      report(wall, poster(0).id, 0, 0)
      await nextTick()
      expect(wall.vm.layout).toBe(before)
    })
  })
})

describe('pairs', () => {
  const tall = n => poster(100 + n)
  const open_mode = posters =>
    mount(AsPosterWall, {
      props: { posters },
      slots: { default: '<i />' }
    })

  it('pairs two tall posters side by side in one lane', () => {
    const wall = open_mode([tall(0), tall(1), tall(2)])
    const [a, b] = wall.vm.layout.places.filter(p => p.top === 0)
    expect(a.lane).toBe(b.lane)
    expect(b.left).toBeGreaterThan(a.left)
  })

  it('opens a paired poster on click and keeps the click from its menu', async () => {
    const clicks = []
    const wall = mount(AsPosterWall, {
      props: { posters: [tall(0), tall(1)] },
      slots: {
        default: `<template #default="{ poster, paired }">
          <i :data-paired="paired" />
        </template>`
      },
      attachTo: document.body
    })
    const [a] = wall.vm.layout.places
    const cell = () => wall.find(`[data-poster="${a.poster.id}"]`)
    cell().element.addEventListener('click', () => clicks.push('cell'))
    cell()
      .find('i')
      .element.addEventListener('click', () => clicks.push('poster'))
    expect(cell().find('i').attributes('data-paired')).toBe('true')
    await cell().find('i').trigger('click')
    expect(clicks).toEqual([])
    const opened = wall.vm.layout.places.find(p => p.poster.id === a.poster.id)
    expect(opened.width).toBeCloseTo(a.width * 2)
    expect(opened.paired).toBeUndefined()
    await cell().find('i').trigger('click')
    expect(clicks).toEqual(['poster', 'cell'])
    wall.unmount()
  })

  it('keeps the clicked poster where it was on screen', async () => {
    const scroll_by = vi.fn()
    vi.stubGlobal('scrollBy', scroll_by)
    const wall = open_mode([tall(0), tall(1), tall(2), tall(3)])
    const [, , c] = wall.vm.layout.places
    await wall.find(`[data-poster="${c.poster.id}"]`).trigger('click')
    const after = wall.vm.layout.places.find(p => p.poster.id === c.poster.id)
    expect(scroll_by).toHaveBeenCalledWith({ top: after.top - c.top })
    vi.unstubAllGlobals()
  })

  it('fills the column with a lone tall poster at its own shape', () => {
    const wall = open_mode([tall(0)])
    const [pair] = open_mode([tall(1), tall(2)]).vm.layout.places
    const [lone] = wall.vm.layout.places
    expect(lone.width).toBeCloseTo(pair.width * 2)
    expect(lone.height).toBeCloseTo(lone.width * 1.7778)
    expect(lone.left).toBe(0)
  })
})
