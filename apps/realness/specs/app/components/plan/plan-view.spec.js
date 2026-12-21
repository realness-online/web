import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import PlanView from '@/components/plan/plan-view.vue'

const at = view => mount(PlanView, { props: { view } })

describe('@/components/plan/plan-view', () => {
  it('switches to the next and previous view with arrow keys', async () => {
    const wrapper = at('dashboard')
    const slider = wrapper.get('fieldset')
    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('choose')?.at(-1)).toEqual(['work'])
    await slider.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('choose')?.at(-1)).toEqual(['work'])
    await wrapper.setProps({ view: 'work' })
    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.emitted('choose')?.at(-1)).toEqual(['dashboard'])
    await slider.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.emitted('choose')?.at(-1)).toEqual(['dashboard'])
  })

  it('wraps around at both ends', async () => {
    const end = at('story')
    await end.get('fieldset').trigger('keydown', { key: 'ArrowRight' })
    expect(end.emitted('choose')?.at(-1)).toEqual(['dashboard'])
    const start = at('dashboard')
    await start.get('fieldset').trigger('keydown', { key: 'ArrowLeft' })
    expect(start.emitted('choose')?.at(-1)).toEqual(['story'])
  })

  it('leaves other keys and modifiers to the page', async () => {
    const wrapper = at('dashboard')
    const slider = wrapper.get('fieldset')
    await slider.trigger('keydown', { key: 'ArrowRight', metaKey: true })
    await slider.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('choose')).toBeUndefined()
  })
})
