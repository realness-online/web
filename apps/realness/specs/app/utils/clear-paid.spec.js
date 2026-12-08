import { describe, it, expect, vi } from 'vite-plus/test'
import { clear_paid } from '@/utils/clear-paid'

const call = href => {
  const history = { state: { kept: true }, replaceState: vi.fn() }
  const done = clear_paid(new URL(href), history)
  return { done, history }
}

describe('@/utils/clear-paid', () => {
  it('drops paid from the account URL in place', () => {
    const { done, history } = call(
      'https://realness.online/account?paid=1#credit'
    )
    expect(done).toBe(true)
    expect(history.replaceState).toHaveBeenCalledWith(
      { kept: true },
      '',
      '/account#credit'
    )
  })

  it('keeps other parameters', () => {
    const { history } = call('https://realness.online/account?paid=1&a=b')
    expect(history.replaceState).toHaveBeenCalledWith(
      { kept: true },
      '',
      '/account?a=b'
    )
  })

  it('leaves a URL without paid alone', () => {
    const { done, history } = call('https://realness.online/account')
    expect(done).toBe(false)
    expect(history.replaceState).not.toHaveBeenCalled()
  })
})
