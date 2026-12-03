import { describe, it, expect } from 'vite-plus/test'
import { shallowMount } from '@vue/test-utils'
import LogoAsLink from '@/components/logo-as-link.vue'

describe('@/components/logo-as-link', () => {
  it('links the realness icon to home', () => {
    const wrapper = shallowMount(LogoAsLink, {
      attrs: { vault: true },
      global: {
        stubs: {
          icon: {
            name: 'icon',
            props: ['name'],
            template: '<svg class="icon" />'
          },
          'router-link': {
            props: ['to'],
            template: '<a :href="to"><slot /></a>'
          }
        }
      }
    })
    const link = wrapper.find('a[aria-label="Realness home"]')
    expect(link.attributes('href')).toBe('/')
    expect(wrapper.find('svg.icon').exists()).toBe(true)
  })
})
