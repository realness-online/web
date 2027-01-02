import { shallowMount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import as_svg from '@/components/posters/as-svg'
import { poster_base_from_html } from '@/utils/poster-base'

const saved = vi.hoisted(() => ({ svg: '', vector: null }))

vi.mock('@/utils/export-poster', () => ({
  stored_poster_base: () => Promise.resolve(saved.svg)
}))

vi.mock('@/utils/itemid', async original => ({
  ...(await original()),
  load: () => Promise.resolve(saved.vector)
}))

vi.mock('@/utils/preference', async () => {
  const { ref } = await import('vue')
  const on = [
    'mosaic',
    'shadow',
    'background',
    'light',
    'regular',
    'medium',
    'bold',
    'sediment',
    'sand',
    'gravel',
    'rocks',
    'boulders'
  ]
  const off = [
    'stroke',
    'edges',
    'drama_back',
    'drama_front',
    'animate',
    'morph',
    'grid',
    'storytelling'
  ]
  return {
    ...Object.fromEntries(on.map(name => [name, ref(true)])),
    ...Object.fromEntries(off.map(name => [name, ref(false)])),
    slice_alignment: ref('ymid'),
    aspect_ratio_mode: ref('auto'),
    camera_y: ref(0)
  }
})

const author = '+14155550142'
const created = '559666932867'
const itemid = `/${author}/posters/${created}`
const shade = name => `<path itemprop="${name}" d="M0 0h10v10z"></path>`
const cutout = (layer, fill) =>
  `<symbol viewbox="0 0 200 100" itemid="/${author}/${layer}/${created}" itemscope="" itemtype="https://realness.online/cutouts"><path fill="${fill}" d="M1 1h4v4z"></path></symbol>`

/** An old poster keeps its shadow paths inline; a new one has a file per layer. */
const posters = {
  old: {
    files: {
      poster: `<svg itemscope="" itemid="${itemid}" viewBox="0 0 400 200">${shade('light')}${shade('bold')}</svg>`
    },
    vector: { light: true, bold: true, cutouts: {} }
  },
  new: {
    files: {
      poster: `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${itemid}" viewBox="0 0 400 200"></svg>`,
      shadows: `<symbol itemid="/${author}/shadows/${created}" itemscope="" itemtype="https://realness.online/shadows" viewbox="0 0 400 200"><rect itemprop="background" width="400" height="200"></rect>${shade('light')}${shade('regular')}${shade('bold')}</symbol>`,
      layers: {
        sand: cutout('sand', '#3e414c'),
        rocks: cutout('rocks', '#151518')
      }
    },
    vector: {
      background: true,
      light: true,
      regular: true,
      bold: true,
      cutouts: { sand: true, rocks: true }
    }
  }
}

/** @param {'old' | 'new'} age */
const drawn = async age => {
  const { files, vector } = posters[age]
  saved.svg = poster_base_from_html(itemid, files)
  saved.vector = {
    id: itemid,
    type: 'posters',
    viewbox: '0 0 400 200',
    width: '400',
    height: '200',
    ...vector
  }
  const wrapper = shallowMount(as_svg, {
    props: { itemid, pin: true },
    global: { stubs: { AsBaseEffects: false } }
  })
  await flushPromises()
  const file = new DOMParser().parseFromString(
    saved.svg,
    'image/svg+xml'
  ).documentElement
  return { wrapper, file }
}

describe('a poster at rest, with every effect off, is its saved file', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      query =>
        /** @type {MediaQueryList} */ ({
          matches: false,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn()
        })
    )
  })

  it.each(['old', 'new'])('draws the %s poster node for node', async age => {
    const { wrapper, file } = await drawn(age)
    const base = wrapper.find('g[data-poster-base]').element
    expect(base.childElementCount).toBe(1)
    expect(base.firstElementChild.isEqualNode(file)).toBe(true)
  })

  it.each(['old', 'new'])(
    'leaves the %s poster at the opacities its file holds',
    async age => {
      const { wrapper, file } = await drawn(age)
      const base = wrapper.find('g[data-poster-base]').element
      const { style } = base
      expect(base.hasAttribute('data-ink-only')).toBe(false)
      expect(style.getPropertyValue('--layer-mask')).toBe('none')
      const shades = file.querySelectorAll('path[data-shade]')
      expect(shades.length).toBeGreaterThan(0)
      for (const path of shades) {
        expect(style.getPropertyValue('--shade-fill')).toBe(
          path.getAttribute('fill-opacity')
        )
        expect(
          style.getPropertyValue(`--${path.getAttribute('data-shade')}-opacity`)
        ).toBe('1')
      }
      const background = file.querySelector('rect[data-shade="background"]')
      if (background)
        expect(style.getPropertyValue('--background-opacity')).toBe(
          background.getAttribute('fill-opacity')
        )
      for (const layer of file.querySelectorAll(
        'g[itemprop="layers"] > g[itemprop]'
      )) {
        const name = layer.getAttribute('itemprop')
        expect(style.getPropertyValue(`--${name}-opacity`)).toBe(
          layer.getAttribute('opacity')
        )
        expect(style.getPropertyValue(`--${name}-visibility`)).toBe('visible')
      }
    }
  )

  it.each(['old', 'new'])('draws nothing over the %s poster', async age => {
    const { wrapper, file } = await drawn(age)
    const effects = wrapper.find('svg[data-poster-effects]')
    const outlines = effects.findAll('g[data-outlines] > path')
    expect(outlines).toHaveLength(
      file.querySelectorAll('path[data-shade]').length
    )
    for (const outline of outlines) {
      expect(outline.attributes('fill')).toBe('none')
      expect(outline.attributes('stroke-width')).toBe('0')
      expect(outline.attributes('stroke-opacity')).toBe('0')
    }
    for (const bar of ['#lightbar-back', '#lightbar-front'])
      expect(effects.find(bar).attributes('style')).toContain(
        'visibility: hidden'
      )
    expect(effects.find('as-edges-stub').exists()).toBe(false)
    const grid = wrapper.find('g[data-grid-overlay]')
    if (grid.exists())
      expect(grid.attributes('data-grid-visible')).toBe('false')
    const painted = effects
      .findAll('[fill]')
      .filter(
        el =>
          el.attributes('fill') !== 'none' &&
          !el.element.closest('#lightbar-back, #lightbar-front')
      )
    expect(painted.map(el => el.element.outerHTML)).toEqual([])
  })
})
