import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import AsBaseEffects from '@/components/posters/as-base-effects.vue'
import { base_parts } from '@/use/base-poster'
import { poster_base_from_html } from '@/utils/poster-base'
import { bold, stroke, shadow, background, mosaic } from '@/utils/preference'

vi.mock('@/use/pattern', () => ({
  use: () => ({
    vector: ref({ bold: {} }),
    fragment: add => `#15555550100-posters-1800000000000-${add}`,
    background_visible: computed(() => background.value),
    light_visible: computed(() => false),
    regular_visible: computed(() => false),
    medium_visible: computed(() => false),
    bold_visible: computed(() => bold.value)
  })
}))

const id = '/+15555550100/posters/1800000000000'
const poster = `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${id}" viewBox="0 0 512 683"></svg>`
const shadows = `<symbol itemid="/+15555550100/shadows/1800000000000" itemscope="" itemtype="https://realness.online/shadows" viewbox="0 0 512 683"><path itemprop="bold" d="M0 0h10v10z"></path></symbol>`

const on_page = () => {
  const base = base_parts(poster_base_from_html(id, { poster, shadows }))
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  root.setAttribute('data-poster-base', '')
  root.innerHTML = base.svg
  const wrapper = mount(AsBaseEffects, {
    props: { base, root },
    attachTo: document.body
  })
  return { base, root, wrapper }
}

describe('as-base-effects', () => {
  beforeEach(() => {
    bold.value = true
    stroke.value = true
    shadow.value = true
    background.value = true
    mosaic.value = true
  })

  it('draws each outline on top, following its shape, with no fill', async () => {
    const { root, wrapper } = on_page()
    await flushPromises()
    const shape = root.querySelector('[data-shade="bold"]')
    const outline = wrapper.find('path')
    expect(outline.attributes('id')).toBe(`${shape.id}-outline`)
    expect(outline.attributes('d')).toBe(shape.getAttribute('d'))
    expect(outline.attributes('mask')).toBe(shape.getAttribute('mask'))
    expect(outline.attributes('fill')).toBe('none')
    expect(outline.attributes('stroke')).toBe(
      'url(#15555550100-posters-1800000000000-radial-light)'
    )
    expect(outline.attributes('stroke-width')).toBe('0.5')

    stroke.value = false
    await flushPromises()
    expect(outline.attributes('stroke-width')).toBe('0')
    expect(outline.attributes('stroke-opacity')).toBe('0')
  })

  it('hides the outlines while they wait for their animation', async () => {
    const { wrapper } = on_page()
    await flushPromises()
    const outlines = wrapper.find('g[data-outlines]')
    expect(outlines.attributes('data-waiting')).toBeUndefined()
    await wrapper.setProps({ waiting: true })
    expect(outlines.attributes('data-waiting')).toBeDefined()
    await wrapper.setProps({ waiting: false })
    expect(outlines.attributes('data-waiting')).toBeUndefined()
  })

  it('fades the base shapes from outside the base', async () => {
    const { root } = on_page()
    await flushPromises()
    expect(root.style.getPropertyValue('--shade-fill')).toBe('0.9')
    expect(root.style.getPropertyValue('--bold-opacity')).toBe('1')
    expect(root.style.getPropertyValue('--background-opacity')).toBe('1')

    bold.value = false
    shadow.value = false
    background.value = false
    await flushPromises()
    expect(root.style.getPropertyValue('--shade-fill')).toBe('0')
    expect(root.style.getPropertyValue('--bold-opacity')).toBe('0')
    expect(root.style.getPropertyValue('--background-opacity')).toBe('0')
  })

  it('marks ink only, where the page paints the background', async () => {
    const { root } = on_page()
    shadow.value = false
    mosaic.value = false
    await flushPromises()
    expect(root.hasAttribute('data-ink-only')).toBe(true)
    expect(root.style.getPropertyValue('--background-opacity')).toBe('0')
  })

  it('leaves the base exactly as the renderer made it', async () => {
    const { base, root } = on_page()
    bold.value = false
    stroke.value = false
    await flushPromises()
    const drawn = root.querySelector(':scope > svg')
    const saved = new DOMParser().parseFromString(
      base.svg,
      'image/svg+xml'
    ).documentElement
    expect(drawn.isEqualNode(document.importNode(saved, true))).toBe(true)
  })
})

describe('base_parts', () => {
  it('names the layers and the shades outlines follow', () => {
    const sand = `<symbol viewbox="0 0 512 683" itemid="/+15555550100/sand/1800000000000" itemscope="" itemtype="https://realness.online/cutouts"><path fill="#3e414c" d="M1 1h4v4z"></path></symbol>`
    const parts = base_parts(
      poster_base_from_html(id, { poster, shadows, layers: { sand } })
    )
    expect(parts.layers).toEqual(['sand'])
    expect(parts.shades).toEqual([
      {
        shade: 'bold',
        id: '15555550100-shadows-1800000000000-bold',
        d: 'M0 0h10v10z',
        mask: 'url(#15555550100-posters-1800000000000-horizontal-mask)'
      }
    ])
    expect(parts.svg).toMatch(/^<svg/)
  })
})
