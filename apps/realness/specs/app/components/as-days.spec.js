import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { shallowMount } from '@vue/test-utils'
import AsDays from '@/components/as-days.vue'

vi.mock('@/utils/sorting', () => ({
  recent_date_first: vi.fn()
}))

vi.mock('@/utils/itemid', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    as_author: vi.fn(id => {
      const m = String(id).match(/^(\/\+[^/]+)/)
      return m ? m[1] : '/+14155550142'
    }),
    as_created_at: vi.fn(id => {
      const parts = String(id).split('/')
      const last = parts[parts.length - 1]
      const n = parseInt(last, 10)
      return Number.isFinite(n) ? n : null
    })
  }
})

vi.mock('@/utils/date', () => ({
  id_as_day: vi.fn(() => '2024-01-15'),
  as_day: vi.fn(() => 'January 15, 2024'),
  is_today: vi.fn(() => false)
}))

describe('@/components/as-days', () => {
  let wrapper

  beforeEach(() => {
    wrapper = shallowMount(AsDays, {
      props: {
        statements: [],
        posters: [],
        paginate: true,
        working: false
      },
      global: {
        stubs: {
          icon: false
        }
      }
    })
  })

  describe('Rendering', () => {
    it('renders as-days section', () => {
      expect(wrapper.find('section[data-days]').exists()).toBe(true)
    })

    it('shows working indicator when working prop is true', async () => {
      await wrapper.setProps({ working: true })
      expect(wrapper.find('header svg').exists()).toBe(true)
    })

    it('renders day articles when not working', () => {
      expect(wrapper.find('section[data-days]').exists()).toBe(true)
    })

    it('hides the pagination sentinel from the accessibility tree', () => {
      const sentinel = wrapper.find('[data-feed-end]')
      expect(sentinel.exists()).toBe(true)
      expect(sentinel.attributes('aria-hidden')).toBe('true')
    })
  })

  describe('Props', () => {
    it('accepts statements prop', () => {
      const statements = [{ id: '/+14155550142/statements/123' }]
      wrapper = shallowMount(AsDays, {
        props: { statements }
      })
      expect(wrapper.props('statements')).toEqual(statements)
    })

    it('accepts posters prop', () => {
      const posters = [{ id: '/+14155550142/posters/123' }]
      wrapper = shallowMount(AsDays, {
        props: { posters }
      })
      expect(wrapper.props('posters')).toEqual(posters)
    })

    it('accepts paginate prop', () => {
      wrapper = shallowMount(AsDays, {
        props: { paginate: false }
      })
      expect(wrapper.props('paginate')).toBe(false)
    })

    it('accepts working prop', () => {
      wrapper = shallowMount(AsDays, {
        props: { working: true }
      })
      expect(wrapper.props('working')).toBe(true)
    })
  })

  describe('Computed Properties', () => {
    it('has filtered_days computed property', () => {
      expect(wrapper.vm.filtered_days_list).toBeDefined()
    })

    it('has thought_feed_slots_list computed property', () => {
      expect(wrapper.vm.thought_feed_slots_list).toBeDefined()
    })

    it('refills days when statement content changes but its id does not', async () => {
      const stmt = {
        id: '/+14155550142/statements/100',
        type: 'thoughts',
        statement: 'before'
      }
      wrapper = shallowMount(AsDays, {
        props: { statements: [stmt], posters: [], paginate: false },
        global: { stubs: { icon: false } },
        slots: {
          default: ({ day }) => day[0][0].statement
        }
      })
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('before')

      await wrapper.setProps({
        statements: [{ ...stmt, statement: 'after' }]
      })
      expect(wrapper.text()).toContain('after')
    })
  })

  describe('thoughts', () => {
    it('groups a day into the thoughts that hold its posters and statements', async () => {
      const author = '/+14155550142'
      const thoughts = []
      wrapper = shallowMount(AsDays, {
        props: {
          statements: [
            {
              id: `${author}/statements/60000`,
              type: 'thoughts',
              statement: 'Cafe'
            }
          ],
          posters: [
            { id: `${author}/posters/0`, type: 'posters' },
            { id: `${author}/posters/120000`, type: 'posters' },
            { id: `${author}/posters/9000000`, type: 'posters' }
          ],
          paginate: false
        },
        global: { stubs: { icon: false } },
        slots: {
          default: props => {
            thoughts.push(...props.thoughts)
            return ''
          }
        }
      })
      await wrapper.vm.$nextTick()
      expect(
        thoughts.map(({ itemid, slots }) => [itemid, slots.length])
      ).toEqual([
        [`${author}/thoughts/0`, 3],
        [`${author}/thoughts/9000000`, 1]
      ])
    })
  })

  describe('storytelling flattened_items', () => {
    const thought = {
      id: '/+14155550142/statements/100',
      type: 'thoughts',
      statement: 'plain text'
    }

    it('omits text thought trains; keeps posters', () => {
      const poster = {
        id: '/+14155550142/posters/200',
        type: 'posters'
      }
      wrapper = shallowMount(AsDays, {
        props: {
          statements: [thought],
          posters: [poster],
          paginate: false,
          working: false,
          storytelling: true
        },
        global: { stubs: { icon: false } }
      })
      const slides = wrapper.findAll('section[data-days] article > section')
      expect(slides).toHaveLength(1)
    })

    it('omits all slides when only text thoughts exist', () => {
      wrapper = shallowMount(AsDays, {
        props: {
          statements: [thought],
          posters: [],
          paginate: false,
          working: false,
          storytelling: true
        },
        global: { stubs: { icon: false } }
      })
      const slides = wrapper.findAll('section[data-days] article > section')
      expect(slides).toHaveLength(0)
    })
  })
})
