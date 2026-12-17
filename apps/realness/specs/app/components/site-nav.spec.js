import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { shallowMount } from '@vue/test-utils'
import SiteNav from '@/components/site-nav.vue'
import { advanced } from '@/utils/preference'

const { mock_current_user, mock_me, mock_route } = vi.hoisted(() => {
  const create_ref = value => ({ value, __v_isRef: true })
  return {
    mock_route: { path: '/' },
    mock_current_user: create_ref(null),
    mock_me: create_ref(undefined)
  }
})

vi.mock('@/utils/serverless', () => ({
  current_user: mock_current_user,
  me: mock_me
}))

vi.mock('vue-router', () => ({ useRoute: () => mock_route }))

const router_link_stub = {
  props: ['to'],
  template: '<a :href="to"><slot /></a>'
}

const mount = () =>
  shallowMount(SiteNav, {
    global: {
      stubs: {
        'logo-as-link': true,
        'router-link': router_link_stub
      }
    }
  })

describe('@/components/site-nav', () => {
  beforeEach(() => {
    mock_route.path = '/'
    mock_current_user.value = null
    mock_me.value = undefined
    advanced.value = false
  })

  it('shows the Dashboard link to a signed-in person', () => {
    expect(mount().find('nav menu a[href="/vault/dashboard"]').exists()).toBe(
      false
    )
    mock_current_user.value = { id: '+1' }
    expect(mount().find('nav menu a[href="/vault/dashboard"]').exists()).toBe(
      true
    )
  })

  it('hides the Terminal link until Advanced is on', async () => {
    const wrapper = mount()
    expect(wrapper.find('nav menu a[href="/terminal"]').exists()).toBe(false)
    advanced.value = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav menu a[href="/terminal"]').exists()).toBe(true)
  })

  it('renders site links away from the home route', () => {
    mock_route.path = '/docs'
    const wrapper = mount()
    const nav = wrapper.find('nav[aria-label="Site"]')
    expect(nav.exists()).toBe(true)
    expect(wrapper.text()).toContain('About')
    expect(wrapper.text()).not.toContain('Docs')
    expect(nav.find('a[href="/pricing"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('License')
    expect(nav.find('a[href="/terms"]').text()).toBe('Legal')
  })

  it('shows the Vault link as its icon alone, named for screen readers', () => {
    mock_route.path = '/docs'
    const wrapper = mount()
    const vault = wrapper.get('nav menu a[href="/vault"]')
    expect(vault.find('icon-stub[name="vault"]').exists()).toBe(true)
    expect(vault.text()).toBe('')
    expect(vault.attributes('aria-label')).toBe('Vault')
    expect(vault.attributes('title')).toBe('Vault')
  })

  it('keeps the account icon beside the logo, labeled with the name', () => {
    mock_route.path = '/docs'
    mock_current_user.value = { uid: 'person-1' }
    mock_me.value = { name: 'Scott' }
    const wrapper = mount()
    const account = wrapper.get('nav > span[data-identity] > a#account')
    expect(account.attributes('href')).toBe('/account')
    expect(account.attributes('aria-label')).toBe('Scott')
    expect(account.element.nextElementSibling.tagName).toBe('LOGO-AS-LINK-STUB')
  })

  it('shows my avatar in place of the silhouette when I have one', () => {
    mock_route.path = '/docs'
    mock_current_user.value = { uid: 'person-1' }
    mock_me.value = { name: 'Scott', avatar: '/+1/posters/2' }
    const account = mount().get('a#account')
    expect(account.find('as-avatar-stub').attributes('itemid')).toBe(
      '/+1/posters/2'
    )
    expect(account.find('icon-stub').exists()).toBe(false)
  })

  it('shows the silhouette when I have no avatar', () => {
    mock_route.path = '/docs'
    mock_current_user.value = { uid: 'person-1' }
    mock_me.value = { name: 'Scott' }
    const account = mount().get('a#account')
    expect(account.find('icon-stub').attributes('name')).toBe('silhouette')
    expect(account.find('as-avatar-stub').exists()).toBe(false)
  })

  it('keeps one top bar on the home route, with the version link at the end', () => {
    const wrapper = mount()
    const identity = wrapper.get('nav > span[data-identity]')
    expect(identity.find('logo-as-link-stub').exists()).toBe(true)
    expect(identity.find('a#account').exists()).toBe(true)
    const version = identity.get('a#about')
    expect(version.attributes('href')).toBe('/docs')
    expect(version.text()).toContain('?')
    expect(identity.element.lastElementChild).toBe(version.element)
  })

  it('keeps the version link on every route, pointing at the docs', () => {
    mock_route.path = '/about'
    const version = mount().get('nav > span[data-identity] > a#about')
    expect(version.attributes('href')).toBe('/docs')
    expect(version.attributes('aria-label')).toBe('Docs')
  })

  it('shows the blog back-link on home when arriving from the blog', () => {
    window.history.replaceState(
      { back: 'https://blog.example/post' },
      '',
      '/?from=blog'
    )
    const wrapper = mount()
    const link = wrapper.get(
      'nav > span[data-identity] > a[href="https://blog.example/post"]'
    )
    expect(link.text()).toBe('←')
    wrapper.unmount()
    window.history.replaceState({}, '', '/')
  })

  it('marks Vault current on the vault page, but not elsewhere', () => {
    mock_route.path = '/vault'
    const current = mount()
    expect(current.get('a[href="/vault"]').attributes('aria-current')).toBe(
      'page'
    )
    current.unmount()
    for (const path of ['/docs', '/blog']) {
      mock_route.path = path
      const wrapper = mount()
      expect(
        wrapper.get('a[href="/vault"]').attributes('aria-current')
      ).toBeUndefined()
      wrapper.unmount()
    }
  })

  it('marks Vault current on a single vault item page', () => {
    mock_route.path = '/vault/+A/plans/2026-12-14/'
    const wrapper = mount()
    expect(wrapper.get('a[href="/vault"]').attributes('aria-current')).toBe(
      'page'
    )
    wrapper.unmount()
  })

  it('types the nav with an absolute itemtype, as microdata requires', () => {
    const nav = mount().find('nav[aria-label="Site"]')
    expect(nav.attributes('itemtype')).toBe(
      'https://schema.org/SiteNavigationElement'
    )
  })
})

describe('one menu on every page', () => {
  beforeEach(() => {
    mock_current_user.value = null
    mock_me.value = undefined
  })

  it('keeps the blog out of the header on every page', () => {
    for (const path of ['/', '/vault', '/terminal', '/about']) {
      mock_route.path = path
      const wrapper = mount()
      expect(wrapper.find('nav > menu a[href="/blog"]').exists()).toBe(false)
      wrapper.unmount()
    }
  })

  it('lays out the same links on home, the vault, and the site', () => {
    for (const path of ['/', '/vault', '/terminal', '/docs']) {
      mock_route.path = path
      const wrapper = mount()
      expect(wrapper.find('details').exists()).toBe(false)
      expect(
        wrapper
          .findAll('nav > menu > a')
          .map(link => link.attributes('aria-label') ?? link.text())
      ).toEqual(['Vault', 'About', 'Legal'])
      wrapper.unmount()
    }
  })

  it('folds About and Legal behind a more button for phones', () => {
    const wrapper = mount()
    expect(wrapper.get('nav > menu > button').attributes('popovertarget')).toBe(
      'site-more'
    )
    expect(wrapper.findAll('#site-more > a').map(link => link.text())).toEqual([
      'About',
      'Legal'
    ])
    wrapper.unmount()
  })

  it('d1: keeps the About link in the experience the reader is in', () => {
    const about = () =>
      mount()
        .findAll('nav > menu a')
        .find(link => link.text() === 'About')
    for (const [path, href] of [
      ['/vault', '/vault/about'],
      ['/vault/about', '/vault/about'],
      ['/terminal', '/vault/about'],
      ['/', '/about'],
      ['/about', '/about']
    ]) {
      mock_route.path = path
      expect(about().attributes('href')).toBe(href)
    }
    mock_route.path = '/vault/about'
    expect(about().attributes('aria-current')).toBe('page')
  })

  it('points the version link at the vault docs inside the vault', () => {
    mock_route.path = '/vault'
    expect(mount().get('a#about').attributes('href')).toBe('/vault/docs')
    mock_route.path = '/about'
    expect(mount().get('a#about').attributes('href')).toBe('/docs')
  })
})
