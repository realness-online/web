import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import {
  enableAutoUnmount as enable_auto_unmount,
  flushPromises as flush_promises,
  mount
} from '@vue/test-utils'

vi.mock('@/utils/serverless', async () => {
  const { ref } = await import('vue')
  return { current_user: ref(null) }
})

import Pay from '@/views/Pay.vue'
import { current_user } from '@/utils/serverless'

const part = (used, limit) => ({
  used,
  limit,
  left: limit - used,
  percent: Math.floor((used / limit) * 100)
})
const free_status = (day = 1000) => ({
  plan: 'free',
  free: { day: part(day, 440000), month: part(day, 12000000) },
  paid: null,
  warn:
    day >= 225000
      ? {
          limit: 'day',
          percent: 90,
          message:
            "You've used 90% of today's free model use. Subscribe for more at https://pay.test/pay"
        }
      : null
})

enable_auto_unmount(after_each)

let calls, assign
before_each(() => {
  current_user.value = { getIdToken: async () => 'token' }
  calls = []
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, search: '', assign })
})

after_each(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const serve = status =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      calls.push({
        url,
        method: init.method ?? 'GET',
        auth: init.headers?.authorization,
        body: init.body
      })
      if (url === '/pay/limit') return new Response(JSON.stringify(status))
      if (url === '/pay/checkout')
        return new Response(
          JSON.stringify({ url: 'https://checkout.stripe.com/c/x' })
        )
      return new Response('', { status: 404 })
    })
  )

describe('pay page', () => {
  it('sells three packs and buys the one clicked through Stripe', async () => {
    serve(free_status(230000))
    const page = mount(Pay)
    await flush_promises()
    expect(page.findAll('button').map(button => button.text())).toEqual([
      'Buy $5',
      'Buy $20',
      'Buy $50'
    ])
    await page.get('button[value="20"]').trigger('click')
    await flush_promises()
    expect(calls.at(-1)).toMatchObject({
      url: '/pay/checkout',
      method: 'POST',
      auth: 'Bearer token',
      body: '{"amount":20}'
    })
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/x')
  })

  it('a person with credit sees what is left, and can buy more', async () => {
    serve({
      ...free_status(),
      plan: 'paid',
      paid: { credit: 5, used: 1.25, left: 3.75, percent: 25 }
    })
    const page = mount(Pay)
    await flush_promises()
    expect(page.get('data').text()).toBe('$3.75')
    expect(page.findAll('button')).toHaveLength(3)
  })

  it('signed out: a pack goes to sign-in first', async () => {
    current_user.value = null
    serve(free_status())
    const page = mount(Pay)
    await flush_promises()
    expect(calls).toHaveLength(0)
    await page.get('button').trigger('click')
    expect(assign).toHaveBeenCalledWith('/sign-on?next=/pay')
  })

  it('a failed limits read still sells the packs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html>', { status: 200 }))
    )
    const page = mount(Pay)
    await flush_promises()
    expect(page.find('[role="alert"]').exists()).toBe(false)
    expect(page.get('button').text()).toBe('Buy $5')
  })

  it('reads limits past any cache', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(free_status())))
    vi.stubGlobal('fetch', fetch)
    mount(Pay)
    await flush_promises()
    expect(fetch.mock.calls[0][1].cache).toBe('no-store')
  })
})
