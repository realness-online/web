import { describe, it, expect } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import AsFieldsetPricing from '@/components/account/as-fieldset-pricing.vue'

describe('@/components/account/as-fieldset-pricing', () => {
  const mount_pricing = () =>
    mount(AsFieldsetPricing, {
      global: {
        stubs: {
          'router-link': {
            props: ['to'],
            template: '<a :href="to"><slot /></a>'
          }
        }
      }
    })

  it('h6: offers each sponsorship tier beside credit, as one row', () => {
    const wrapper = mount_pricing()
    expect(wrapper.find('fieldset[data-pricing]').exists()).toBe(true)
    const links = wrapper.findAll('ul[aria-label="Sponsorship tiers"] a')
    expect(links.map(link => link.find('strong').text())).toEqual([
      'Endorse',
      'Teams',
      'Organizations'
    ])
    expect(links.map(link => link.attributes('href'))).toEqual([
      '/pricing/endorse',
      '/pricing/teams',
      '/pricing/enterprise'
    ])
    expect(wrapper.text()).toContain(
      'Realness stays open because people back it'
    )
    expect(links[0].text()).toContain('Make your posters')
  })

  it('offers prints in the sponsor row, as a button to the prints page', () => {
    const prints = mount_pricing().get('a[data-prints]')
    expect(prints.text()).toBe('Prints')
    expect(prints.attributes('href')).toBe('/prints')
  })
})
