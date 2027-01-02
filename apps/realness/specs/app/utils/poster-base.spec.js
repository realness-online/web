import { describe, it, expect } from 'vitest'
import { poster_base_from_html, viewbox_transform } from '@/utils/poster-base'
import { get_item } from '@/utils/item'

const id = '/+15555550100/posters/1800000000000'
const q = '15555550100-posters-1800000000000'

const stops = name =>
  `<linearGradient id="${q}-${name}"><stop itemprop="${name}" stop-color="oklch(0.611 0.004 286)" offset="0%"></stop><stop itemprop="${name}" stop-color="oklch(0.436 0.038 71)" offset="100%"></stop></linearGradient>`

const poster_html = `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${id}" viewBox="0 0 512 683"><use itemprop="shadow" href="#x"></use><rect id="lightbar-back" fill="url(#lightbar)"></rect><defs>${stops('radial')}${stops('vertical')}${stops('horizontal')}</defs></svg>`

const shade = (name, dash) =>
  `<path itemprop="${name}" d="M0 0h10v10z" fill="url(#a)" fill-opacity="0.9" stroke="url(#b)" stroke-width="0.5" stroke-dasharray="${dash}"><animate attributename="opacity" begin="indefinite"></animate></path>`

const shadows_html = `<symbol itemid="/+15555550100/shadows/1800000000000" itemscope="" itemtype="https://realness.online/shadows" viewbox="0 0 512 683"><rect itemprop="background" width="512" height="683" fill="url(#c)"></rect>${shade('light', '8, 16')}${shade('regular', '13, 21')}${shade('bold', '4, 32')}</symbol>`

const sand_html = `<symbol viewbox="0 0 256 341.5" itemid="/+15555550100/sand/1800000000000" itemscope="" itemtype="https://realness.online/cutouts"><path fill="#3e414c" d="M1 1h4v4z" data-progress="83" index="426"></path></symbol>`

const parse = svg =>
  new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement

describe('@/utils/poster-base', () => {
  const svg = poster_base_from_html(id, {
    poster: poster_html,
    shadows: shadows_html,
    layers: { sand: sand_html, rocks: null }
  })
  const root = parse(svg)

  it('is one standalone SVG poster item', () => {
    expect(root.localName).toBe('svg')
    expect(root.getAttribute('itemscope')).toBe('')
    expect(root.getAttribute('itemid')).toBe(id)
    expect(root.getAttribute('viewBox')).toBe('0 0 512 683')
    const item = get_item(svg, id)
    expect(item.radial).toHaveLength(2)
    expect(item.horizontal).toHaveLength(2)
  })

  it('holds shapes and fills, and no derived effects', () => {
    expect(svg).not.toMatch(/stroke|<animate|lightbar|data-edges|style=/)
    const shades = [...root.querySelectorAll('[data-shade]')].map(el =>
      el.getAttribute('data-shade')
    )
    expect(shades).toEqual(['background', 'light', 'regular', 'bold'])
    const light = root.querySelector('[data-shade="light"]')
    expect(light.id).toBe('15555550100-shadows-1800000000000-light')
    expect(light.getAttribute('fill')).toBe(`url(#${q}-vertical-light)`)
    expect(light.getAttribute('mask')).toBe(`url(#${q}-horizontal-mask)`)
    expect(root.querySelector(`[id="${q}-vertical-light"] stop`)).not.toBeNull()
  })

  it('keeps each geology layer as a group drawn at rest opacity', () => {
    const sand = root.querySelector(`g[itemprop="layers"] > g[itemprop="sand"]`)
    expect(sand.id).toBe('15555550100-sand-1800000000000')
    expect(sand.getAttribute('transform')).toBe('translate(0 0) scale(2)')
    const path = sand.querySelector('path')
    expect(path.getAttribute('fill')).toBe('#3e414c')
    expect(path.hasAttribute('data-progress')).toBe(false)
    expect(root.querySelector('g[itemprop="rocks"]')).toBeNull()
    const drawn = [...root.querySelectorAll(':scope > *:not(defs)')].map(
      el => el.getAttribute('href') ?? el.getAttribute('itemprop')
    )
    expect(drawn).toEqual(['shadows', 'layers'])
    expect(root.querySelector('defs g[itemprop="shadows"]')).toBeNull()
    const layers = [
      ...root.querySelectorAll(':scope > g[itemprop="layers"] > g')
    ].map(group => [group.id, group.getAttribute('opacity')])
    expect(layers).toEqual([['15555550100-sand-1800000000000', '0.5']])
    expect(root.querySelectorAll('use')).toHaveLength(0)
    expect(
      [...root.querySelector('defs').children].every(child =>
        ['linearGradient', 'radialGradient', 'mask'].includes(child.localName)
      )
    ).toBe(true)
  })

  it('reads an old poster with its shadow paths inline', () => {
    const old_id = '/+15555550100/posters/1500000000000'
    const old = poster_base_from_html(old_id, {
      poster: `<svg itemscope="" itemid="${old_id}" viewBox="0 0 333 444"><path itemprop="bold" d="M0 0h1v1z"></path></svg>`
    })
    const root = parse(old)
    const shades = [...root.querySelectorAll('[data-shade]')]
    expect(shades.map(el => el.getAttribute('data-shade'))).toEqual([
      'background',
      'bold'
    ])
    expect(root.querySelector('[itemprop="radial"]')).toBeNull()
    expect(
      root
        .querySelector(`[id$="-vertical-bold"] stop`)
        .getAttribute('stop-color')
    ).toMatch(/^oklch/)
  })

  it('names the poster by where it is stored, whatever its file says', () => {
    const misnamed = poster_html.replace(
      `itemid="${id}"`,
      'itemid="/+15555550100/posters/undefined"'
    )
    const svg = parse(poster_base_from_html(id, { poster: misnamed }))
    expect(svg.getAttribute('itemid')).toBe(id)
    expect(svg.outerHTML).not.toContain('undefined')
  })

  it('fits one viewBox in another, centered', () => {
    expect(viewbox_transform('0 0 100 100', '0 0 100 100')).toBeUndefined()
    expect(viewbox_transform('0 0 50 50', '0 0 100 200')).toBe(
      'translate(0 50) scale(2)'
    )
  })
})
