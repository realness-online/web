import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import Cover from '@/components/plan/as-cover.vue'

vi.mock('@/utils/settled-user', () => ({ settled_token: async () => 'token' }))

const plan = {
  itemid: '/+1/projects/1',
  path: 'Projects/a.md',
  title: 'A',
  area: '',
  diagram: 'flowchart TD',
  story: 'Wins so far.',
  nodes: { open: 1, done: 0, active: [], blocked: [] }
}

const cover = (story, shown = plan) =>
  mount(Cover, {
    props: { plan: shown, story },
    global: {
      stubs: {
        'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })

describe('a plan cover', () => {
  it('shows the diagram in the work view', () => {
    const wrapper = cover(false)
    expect(wrapper.find('pre.mermaid').exists()).toBe(true)
    expect(wrapper.find('[itemprop="abstract"]').exists()).toBe(false)
    expect(wrapper.get('h3 a').attributes('href')).toBe('/vault/+1/projects/1')
  })

  it('shows the story in place of the diagram in the story view', () => {
    const wrapper = cover(true)
    expect(wrapper.get('[itemprop="abstract"]').text()).toBe('Wins so far.')
    expect(wrapper.find('pre.mermaid').exists()).toBe(false)
    expect(wrapper.get('h3 a').attributes('href')).toBe(
      '/vault/+1/projects/1?view=story'
    )
  })
  it('loads story images beside the plan through the vault', async () => {
    const fetch = vi.fn(async () => new Response(new Blob(['x'])))
    vi.stubGlobal('fetch', fetch)
    URL.createObjectURL = () => 'blob:scene'
    URL.revokeObjectURL = () => {}
    const wrapper = cover(true, { ...plan, story: '![Scene](still/scene.jpg)' })
    await flushPromises()
    expect(fetch.mock.calls[0][0]).toBe(
      '/v1/vault/attachment?itemid=%2F%2B1%2Fprojects%2F1&name=still%2Fscene.jpg'
    )
    expect(wrapper.get('img').attributes('src')).toBe('blob:scene')
    vi.unstubAllGlobals()
  })
})
