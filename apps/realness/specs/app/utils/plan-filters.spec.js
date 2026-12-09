import { describe, expect, it } from 'vite-plus/test'
import { in_filter, plan_filters } from '@/utils/plan-filters'

const plan = (source, area, topic = '') => ({ source, area, topic })

/** 40 plans: 26 mine with 12 topics, 9 in one org, 2 in another, 1 in a third, 2 from the commons. */
const forty = [
  ...['chat', 'chat', 'chat', 'sync', 'sync', 'posters', 'posters', 'music']
    .concat(['blog', 'site', 'pi', 'nvim', 'doom', 'kata', 'print', 'shop'])
    .map(topic => plan('mine', 'Realness', topic)),
  ...Array.from({ length: 10 }, () => plan('mine', 'Realness')),
  ...Array.from({ length: 9 }, (_, n) =>
    plan('org', 'Realness', n < 3 ? 'chat' : '')
  ),
  plan('org', 'Fryxell'),
  plan('org', 'Fryxell', 'leads'),
  plan('org', 'Brayness'),
  plan('commons', 'Art'),
  plan('commons', 'Blog')
]

describe('f1: plan filters', () => {
  it('40 plans give at most 8 filters, none holding one plan only', () => {
    expect(forty).toHaveLength(40)
    const filters = plan_filters(forty)
    expect(filters.length).toBeLessThanOrEqual(8)
    for (const name of filters)
      expect(
        forty.filter(each => in_filter(each, name)).length,
        name
      ).toBeGreaterThan(1)
  })

  it('names places first, mine then each org then the commons, then topics', () => {
    expect(plan_filters(forty)).toEqual([
      'My vault',
      'Fryxell',
      'Realness',
      'Commons',
      'chat',
      'posters',
      'sync'
    ])
  })

  it('a filter holds a plan by its place or its topic', () => {
    const mine = plan('mine', 'Realness', 'chat')
    expect(in_filter(mine, 'My vault')).toBe(true)
    expect(in_filter(mine, 'chat')).toBe(true)
    expect(in_filter(mine, 'Realness')).toBe(false)
    expect(in_filter(plan('org', 'Realness'), 'Realness')).toBe(true)
    expect(in_filter(mine, '')).toBe(true)
  })
})
