import { describe, it, expect, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import AsFieldsetCredit from '@/components/account/as-fieldset-credit'

vi.mock('@/utils/settled-user', () => ({
  settled_token: vi.fn(() => Promise.resolve('token'))
}))

vi.mock('@/utils/serverless', () => ({
  current_user: { value: { getIdToken: () => Promise.resolve('token') } }
}))

describe('as-fieldset-credit', () => {
  it('shows the credit left and the packs to buy more', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ paid: { left: 7.5 } }), { status: 200 })
      )
    )
    const wrapper = mount(AsFieldsetCredit)
    await flushPromises()
    expect(wrapper.find('data').attributes('value')).toBe('7.5')
    expect(wrapper.find('p').text()).toBe('$7.50 to spend')
    expect(wrapper.find('menu[data-buy-credit] button').exists()).toBe(true)
  })

  it('after checkout, waits until the new pack lands', async () => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/account?paid=1')
    const lefts = [2, 2, 22]
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ paid: { left: lefts.shift() } }), {
          status: 200
        })
      )
    )
    const wrapper = mount(AsFieldsetCredit)
    await flushPromises()
    expect(wrapper.find('[role=status]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.find('data').attributes('value')).toBe('22')
    expect(wrapper.find('[role=status]').exists()).toBe(false)
    window.history.replaceState(null, '', '/')
    vi.useRealTimers()
  })

  it('shows why the balance cannot be read', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(new Response('', { status: 404 }))
    )
    const wrapper = mount(AsFieldsetCredit)
    await flushPromises()
    expect(wrapper.find('p').text()).toBe('Could not read your limits (404)')
  })
})
