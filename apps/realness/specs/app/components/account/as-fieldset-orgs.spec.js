import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import AsFieldsetOrgs from '@/components/account/as-fieldset-orgs'

vi.mock('@/utils/settled-user', () => ({
  settled_token: vi.fn(() => Promise.resolve('token'))
}))

const answer = body =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))

const sms = {
  name: '+share-more-stories',
  title: 'Share More Stories',
  short: 'SMS',
  url: 'https://sharemorestories.com/',
  founder: '+16282281824',
  people: [
    { name: 'Scott', phone: '+16282281824', role: 'founder' },
    { name: 'Christian Warren', phone: '+18622535338', role: 'member' },
    { name: '', phone: '+442079460958', role: 'member' }
  ]
}

describe('as-fieldset-orgs', () => {
  let orgs
  beforeEach(() => {
    orgs = [sms]
    globalThis.fetch = vi.fn(() => answer({ orgs }))
  })

  it('shows each org by name, short name, and icon', async () => {
    const wrapper = mount(AsFieldsetOrgs)
    await flushPromises()
    expect(wrapper.get('h4').text()).toBe('Organizations')
    expect(wrapper.find('h5[itemprop="name"]').text()).toBe(
      'Share More Stories'
    )
    expect(wrapper.find('[itemprop="alternateName"]').text()).toBe('SMS')
    expect(wrapper.find('img[itemprop="logo"]').attributes('src')).toBe(
      'https://sharemorestories.com/favicon.ico'
    )
  })

  it('titles a folder name when the page has no name', async () => {
    orgs = [{ name: '+family', people: [] }]
    const wrapper = mount(AsFieldsetOrgs)
    await flushPromises()
    expect(wrapper.find('h5[itemprop="name"]').text()).toBe('Family')
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('lists people with formatted phones; the founder is marked', async () => {
    const wrapper = mount(AsFieldsetOrgs)
    await flushPromises()
    expect(wrapper.find('[itemprop="founder"] [itemprop="name"]').text()).toBe(
      'Scott'
    )
    expect(
      wrapper.findAll('[itemprop="telephone"]').map(phone => phone.text())
    ).toEqual(['(628) 228-1824', '(862) 253-5338', '+44 20 7946 0958'])
  })

  it('shows nothing when I am in no org', async () => {
    orgs = []
    const wrapper = mount(AsFieldsetOrgs)
    await flushPromises()
    expect(wrapper.find('fieldset').exists()).toBe(false)
  })

  it('offers no forms; people and orgs are added in chat', async () => {
    globalThis.fetch = vi.fn(() => answer({ orgs, admin: true }))
    const wrapper = mount(AsFieldsetOrgs)
    await flushPromises()
    expect(wrapper.find('form').exists()).toBe(false)
  })
})
