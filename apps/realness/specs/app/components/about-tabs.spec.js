import { describe, it, expect } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import AboutTabs from '@/components/about-tabs.vue'
import VaultAbout from '@/views/VaultAbout.vue'

const stubs = {
  'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }
}

describe('@/components/about-tabs', () => {
  it('d1: offers Thoughts and Vault, and marks the one open', () => {
    const wrapper = mount(AboutTabs, {
      props: { tab: 'vault' },
      global: { stubs }
    })
    const links = wrapper.findAll('nav[aria-label="Experiences"] a')
    expect(links.map(link => [link.text(), link.attributes('href')])).toEqual([
      ['Thoughts', '/about'],
      ['Vault', '/vault/about']
    ])
    expect(links[1].attributes('aria-current')).toBe('page')
    expect(links[0].attributes('aria-current')).toBeUndefined()
  })
})

describe('@/views/VaultAbout', () => {
  it('d1: describes the vault, and every link stays in the vault', () => {
    const wrapper = mount(VaultAbout, { global: { stubs } })
    expect(wrapper.get('h1').text()).toBe('Vault')
    for (const heading of ['Your notes', 'Chat', 'Plans', 'Organizations'])
      expect(wrapper.text()).toContain(heading)
    const hrefs = wrapper
      .findAll('article a')
      .map(link => link.attributes('href'))
    expect(hrefs).toEqual(['/vault', '/vault/docs'])
  })
})
