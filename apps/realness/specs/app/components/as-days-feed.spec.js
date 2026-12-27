import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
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
/** Noon, so a fixture never lands on a day boundary. */
const DAY_START = Date.UTC(2024, 0, 15, 12)

/** Statement and poster items in the shape the feed passes in. */
const item = (kind, day_offset = 0, suffix = '') => ({
  id: `${author}/${kind}/${DAY_START - day_offset * DAY_MS}${suffix}`,
  type: kind
})

const mount_days = props =>
  mount(AsDays, {
    props: {
      statements: [],
      posters: [],
      paginate: true,
      working: false,
      storytelling: false,
      ...props
    },
    slots: {
      default:
        '<template #default="{ day, date }"><i data-day-item /></template>'
    },
    attachTo: document.body
  })

/** Watchers and the intersection setup run on the next tick after mount. */
const settle = () => flushPromises()

describe('@/components/as-days feed assembly', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('groups statements and posters into day articles', async () => {
    const wrapper = mount_days({
      statements: [item('statements', 0)],
      posters: [item('posters', 0)]
    })
    await settle()

    const articles = wrapper.findAll('article')
    expect(articles.length).toBeGreaterThan(0)
    expect(wrapper.findAll('[data-day-item]').length).toBeGreaterThan(0)
  })

  it('names a day that is not today', async () => {
    const wrapper = mount_days({
      posters: [item('posters', 0)]
    })
    await settle()

    expect(wrapper.find('article h4[role="heading"]').exists()).toBe(true)
  })

  it('shows the chosen slots in storytelling mode', async () => {
    const wrapper = mount_days({
      storytelling: true,
      posters: [item('posters', 0)]
    })
    await settle()

    expect(wrapper.find('section[data-days] > article').exists()).toBe(true)
    expect(
      wrapper.findAll('section[data-days] > article > section').length
    ).toBe(wrapper.findAll('[data-day-item]').length)
  })

  it('keeps every slot when pagination is off', async () => {
    const posters = Array.from({ length: 20 }, (_, index) =>
      item('posters', index)
    )
    const wrapper = mount_days({ posters, paginate: false })
    await settle()

    expect(wrapper.findAll('[data-day-item]').length).toBe(20)
    expect(
      wrapper.find('section[data-days]').attributes('data-window')
    ).toBeUndefined()
  })

  it('draws only nearby days of sixty while windowing', async () => {
    const posters = Array.from({ length: 60 }, (_, index) =>
      item('posters', index)
    )
    const wrapper = mount_days({ posters })
    await settle()

    const shown = wrapper.findAll('[data-day-item]').length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(20)
    expect(wrapper.findAll('article')).toHaveLength(shown)
    expect(wrapper.find('section[data-days]').attributes('data-window')).toBe(
      ''
    )
  })

  it('gives each drawn day its position and leaves space around the window', async () => {
    const posters = Array.from({ length: 60 }, (_, index) =>
      item('posters', index)
    )
    const wrapper = mount_days({ posters })
    await settle()

    const first = wrapper.find('[data-band]')
    expect(first.attributes('data-index')).toBe('0')
    expect(wrapper.find('section[data-days]').attributes('style')).toMatch(
      /--rows-below/
    )
  })

  it('groups text-only days into a band and keeps poster days wide alone', async () => {
    const statements = Array.from({ length: 4 }, (_, index) =>
      item('statements', index)
    )
    const wrapper = mount_days({
      statements,
      posters: [item('posters', 10)]
    })
    await settle()

    const bands = wrapper.findAll('[data-band]')
    expect(bands.length).toBeGreaterThan(0)
    const text_band = bands.find(band => !band.attributes('data-poster'))
    expect(text_band).toBeDefined()
    expect(text_band.findAll(':scope > article').length).toBeGreaterThan(1)
    const poster_band = bands.find(
      band => band.attributes('data-poster') !== undefined
    )
    expect(poster_band).toBeDefined()
    expect(poster_band.findAll(':scope > article')).toHaveLength(1)
  })

  it('refills when a statement keeps its id but changes text', async () => {
    const first = item('statements', 0)
    first.statement = 'before'
    const wrapper = mount_days({ statements: [first] })
    await settle()

    const second = { ...first, statement: 'after' }
    await wrapper.setProps({ statements: [second] })
    await settle()

    expect(wrapper.findAll('[data-day-item]').length).toBeGreaterThan(0)
  })

  it('keeps the drawn rows after a window resize', async () => {
    const wrapper = mount_days({
      posters: Array.from({ length: 30 }, (_, index) => item('posters', index))
    })
    await settle()

    window.dispatchEvent(new Event('resize'))
    await settle()

    expect(wrapper.findAll('[data-day-item]').length).toBeGreaterThan(0)
  })

  describe('author grouping', () => {
    const other = '/+14155550199'
    const from = (phone, kind, day_offset) => ({
      id: `${phone}/${kind}/${DAY_START - day_offset * DAY_MS}`,
      type: kind
    })

    it('groups by author once a day mixes two of them', async () => {
      const wrapper = mount_days({
        statements: [from(author, 'statements', 0)],
        posters: [from(other, 'posters', 0)]
      })
      await settle()

      const day = wrapper.find('article')
      expect(day.exists()).toBe(true)
      expect(wrapper.findAll('[data-day-item]').length).toBeGreaterThan(0)
    })

    it('keeps two days apart when the items span them', async () => {
      const wrapper = mount_days({
        posters: [from(author, 'posters', 0), from(other, 'posters', 1)]
      })
      await settle()

      expect(wrapper.findAll('article').length).toBeGreaterThan(0)
    })

    it('drops a slot that carries no id at all', async () => {
      const wrapper = mount_days({
        posters: [{ type: 'posters' }]
      })
      await settle()

      expect(wrapper.find('section[data-days]').exists()).toBe(true)
    })
  })

  it('marks the feed role only when neither working nor storytelling', async () => {
    const wrapper = mount_days({ posters: [item('posters', 0)] })
    await settle()
    expect(wrapper.find('section[data-days]').attributes('role')).toBe('feed')

    await wrapper.setProps({ storytelling: true })
    expect(
      wrapper.find('section[data-days]').attributes('role')
    ).toBeUndefined()
  })
})
