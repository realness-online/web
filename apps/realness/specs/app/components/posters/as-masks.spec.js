import { describe, it, expect } from 'vite-plus/test'
import { shallowMount } from '@vue/test-utils'
import { nextTick } from 'vue'
import as_masks from '@/components/posters/as-masks'
import { shadow, light, bold } from '@/utils/preference'

const itemid = '/+14151234356/posters/1770000000000'

describe('@/components/posters/as-masks.vue', () => {
  it('renders horizontal, radial, and vertical masks with suffixed ids', () => {
    const wrapper = shallowMount(as_masks, { props: { itemid } })
    const masks = wrapper.findAll('mask')
    expect(masks).toHaveLength(4)
    expect(masks[0].attributes('id')).toContain('horizontal-mask')
    expect(masks[1].attributes('id')).toContain('radial-mask')
    expect(masks[2].attributes('id')).toContain('vertical-mask')
    expect(masks[3].attributes('id')).toContain('cutout-shadow-dim')
  })

  it('fills each mask rect with a fragment url suffix', () => {
    const wrapper = shallowMount(as_masks, { props: { itemid } })
    const fills = wrapper.findAll('rect').map(r => r.attributes('fill'))
    expect(fills).toHaveLength(4)
    expect(fills[0]).toMatch(/url\(.+horizontal-background\)/)
    expect(fills[1]).toMatch(/url\(.+radial-background\)/)
    expect(fills[2]).toMatch(/url\(.+vertical-background\)/)
  })

  it('falls back to the suffix for a query when itemid is missing', () => {
    const wrapper = shallowMount(as_masks, { props: { itemid: '' } })
    const masks = wrapper.findAll('mask')
    expect(masks[0].attributes('id')).toBe('horizontal-mask')
  })

  it('emits one mask per subject from the live subject list', () => {
    const subjects = {
      value: [
        { id: '1700000900001', name: 'Flower', keys: new Set(['rocks:3']) },
        { id: '1700000900002', name: 'Foreground', keys: new Set(['sand:7']) }
      ]
    }
    const wrapper = shallowMount(as_masks, {
      props: { itemid },
      global: { provide: { 'mask-pen': { subjects } } }
    })
    const masks = wrapper.findAll('mask')
    expect(masks).toHaveLength(6)
    expect(masks[4].attributes('id')).toContain(`subjects/1700000900001`)
    expect(masks[5].attributes('id')).toContain(`subjects/1700000900002`)
  })

  it('dims the cutouts with real copies of the base shades, so morph can move them', () => {
    const shade = {
      shade: 'light',
      id: '14151234356-shadows-1770000000000-light',
      d: 'M0 0h10v10z',
      mask: 'url(#14151234356-posters-1770000000000-vertical-mask)'
    }
    const wrapper = shallowMount(as_masks, {
      props: {
        itemid,
        base: true,
        shades: [shade],
        shadows_transform: 'scale(2)'
      }
    })
    const dim = wrapper.find('mask[id$="cutout-shadow-dim"]')
    expect(dim.find('use').exists()).toBe(false)
    const copy = dim.find(`path[id="${shade.id}-dim"]`)
    expect(copy.attributes('d')).toBe(shade.d)
    expect(copy.attributes('mask')).toBe(shade.mask)
    expect(dim.find('g').attributes('transform')).toBe('scale(2)')
  })

  it('dims the cutouts only where a shade that is on shows', async () => {
    const shades = ['light', 'bold'].map(shade => ({
      shade,
      id: `14151234356-shadows-1770000000000-${shade}`,
      d: 'M0 0h10v10z',
      mask: null
    }))
    shadow.value = true
    light.value = true
    bold.value = true
    const wrapper = shallowMount(as_masks, {
      props: { itemid, base: true, shades }
    })
    light.value = false
    await nextTick()
    const opacity = shade =>
      wrapper.find(`path[id$="-${shade}-dim"]`).attributes('style')
    expect(opacity('light')).toContain('opacity: 0')
    expect(opacity('bold')).toContain('opacity: 1')
    light.value = true
  })
})
