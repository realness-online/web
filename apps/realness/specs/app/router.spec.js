import { describe, it, expect, vi } from 'vite-plus/test'
import { ref } from 'vue'

vi.unmock('vue-router')

vi.mock('@/utils/serverless', () => ({
  current_user: ref(null),
  me: ref(null)
}))

const { default: router } = await import('@/router')
const { current_user, me } = await import('@/utils/serverless')
const { scrollBehavior } = router.options

describe('@/router', () => {
  const route_for = path => router.options.routes.find(r => r.path === path)

  it('opens a vault note at its own path, and moves an old # link there', async () => {
    await router.push('/vault/+1555/projects/1')
    expect(router.currentRoute.value.params.itemid).toBe('+1555/projects/1')
    await router.push('/vault#/+1555/projects/2')
    expect(router.currentRoute.value.fullPath).toBe('/vault/+1555/projects/2')
    await router.push('/vault/docs')
    expect(router.currentRoute.value.params.itemid).toBeUndefined()
  })

  it('opens a plan at its bare address, with or without a trailing slash', async () => {
    await router.push('/+1555/projects/1796018587027/')
    expect(router.currentRoute.value.fullPath).toBe(
      '/vault/+1555/projects/1796018587027'
    )
    expect(router.currentRoute.value.params.itemid).toBe(
      '+1555/projects/1796018587027'
    )
    await router.push('/+1555/projects/2')
    expect(router.currentRoute.value.fullPath).toBe('/vault/+1555/projects/2')
  })

  it('opens a person at their own address, on their profile', async () => {
    await router.push('/+1555')
    expect(router.currentRoute.value.fullPath).toBe('/+1555')
    expect(router.currentRoute.value.params.phone_number).toBe('+1555')
  })

  it('makes /sign-on a page of its own', () => {
    expect(route_for('/sign-on').component).toBeTypeOf('function')
    expect(route_for('/sign-on').redirect).toBeUndefined()
  })

  it('shows the sign-on page to anyone not yet signed on', () => {
    current_user.value = null
    expect(route_for('/sign-on').beforeEnter({ query: {} })).toBe(true)
    current_user.value = { uid: 'u1' }
    me.value = {}
    expect(route_for('/sign-on').beforeEnter({ query: {} })).toBe(true)
    current_user.value = null
    me.value = null
  })

  it('sends someone already signed on where they were going', () => {
    current_user.value = { uid: 'u1' }
    me.value = { name: 'Scott Fryxell' }
    const enter = route_for('/sign-on').beforeEnter
    expect(enter({ query: {} })).toBe('/account')
    expect(enter({ query: { next: '/discover' } })).toBe('/discover')
    expect(enter({ query: { next: '//evil.example' } })).toBe('/account')
    current_user.value = null
    me.value = null
  })

  it('keeps someone signed on on the page when a terminal is waiting', () => {
    current_user.value = { uid: 'u1' }
    me.value = { name: 'Scott Fryxell' }
    const enter = route_for('/sign-on').beforeEnter
    expect(
      enter({ query: { cli: '53124', state: 's'.repeat(32), code: '428913' } })
    ).toBe(true)
    expect(enter({ query: { cli: 'bad', state: 's'.repeat(32) } })).toBe(
      '/account'
    )
    current_user.value = null
    me.value = null
  })

  it('sends old /account?sign-in links to the sign-on page', () => {
    const enter = route_for('/account').beforeEnter
    expect(enter({ query: {} })).toBe(true)
    expect(enter({ query: { 'sign-in': '', next: '/discover' } })).toEqual({
      path: '/sign-on',
      query: { next: '/discover' }
    })
  })

  it('signs on before /admin and /terminal, and leaves /pay open', async () => {
    for (const path of ['/admin', '/terminal']) {
      const enter = route_for(path).beforeEnter
      current_user.value = null
      expect(await enter({ fullPath: `${path}?paid` })).toEqual({
        path: '/sign-on',
        query: { next: `${path}?paid` }
      })
      current_user.value = { uid: 'u' }
      expect(await enter({ fullPath: path })).toBe(true)
    }
    expect(route_for('/pay').beforeEnter).toBeUndefined()
    current_user.value = null
  })

  it('waits for a reload to restore the session instead of asking again', async () => {
    current_user.value = undefined
    let settled = null
    const entered = route_for('/terminal')
      .beforeEnter({ fullPath: '/terminal' })
      .then(result => (settled = result))
    await Promise.resolve()
    expect(settled).toBe(null)
    current_user.value = { uid: 'u' }
    expect(await entered).toBe(true)
    current_user.value = undefined
    const refused = route_for('/terminal').beforeEnter({
      fullPath: '/terminal'
    })
    current_user.value = null
    expect(await refused).toEqual({
      path: '/sign-on',
      query: { next: '/terminal' }
    })
  })

  it('sends /sign-in to /sign-on', () => {
    expect(route_for('/sign-in').redirect({ query: { next: '/x' } })).toEqual({
      path: '/sign-on',
      query: { next: '/x' }
    })
  })

  it('restores a saved position', () => {
    const saved = { top: 240 }
    expect(scrollBehavior({ path: '/about' }, { path: '/' }, saved)).toBe(saved)
  })

  it('treats a note link as the note, not an element id', () => {
    const to = {
      path: '/vault',
      hash: '#olxW625le8JL7L-NKakKIw',
      meta: { note: true }
    }
    expect(scrollBehavior(to, { path: '/' }, null)).toEqual({ top: 0 })
  })

  it('scrolls a hash into view', () => {
    const to = { path: '/docs', hash: '#install' }
    expect(scrollBehavior(to, { path: '/' }, null)).toEqual({
      el: '#install',
      behavior: 'smooth'
    })
  })

  it('keeps the scroll position between pricing tiers', () => {
    const to = { path: '/pricing/teams' }
    const from = { path: '/pricing/endorse' }
    expect(scrollBehavior(to, from, null)).toBe(false)
  })

  it('scrolls to the top when arriving at pricing from elsewhere', async () => {
    const to = { path: '/pricing/teams' }
    const position = await scrollBehavior(to, { path: '/' }, null)
    expect(position).toEqual({ top: 0 })
  })

  it('scrolls to the top on an ordinary navigation', async () => {
    const to = { path: '/about' }
    const position = await scrollBehavior(to, { path: '/docs' }, null)
    expect(position).toEqual({ top: 0 })
  })
})

describe('vault routes', () => {
  it('opens the vault docs as a tab of the docs page; d1: About has a Vault tab', () => {
    const route_for = path => router.options.routes.find(r => r.path === path)
    expect(route_for('/vault/about').meta).toEqual({ note: true })
    expect(route_for('/vault/docs').props).toEqual({ tab: 'vault' })
  })
})
