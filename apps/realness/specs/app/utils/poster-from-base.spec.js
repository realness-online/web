import { describe, it, expect } from 'vitest'
import { poster_base_from_html } from '@/utils/poster-base'
import { html_from_base } from '@/utils/poster-from-base'
import { get_item } from '@/utils/item'

const id = '/+15555550100/posters/1800000000000'
const shadows_id = '/+15555550100/shadows/1800000000000'
const sand_id = '/+15555550100/sand/1800000000000'

const stops = name =>
  `<linearGradient><stop itemprop="${name}" stop-color="oklch(0.611 0.004 286)" offset="0%"></stop><stop itemprop="${name}" stop-color="oklch(0.436 0.038 71)" offset="100%"></stop></linearGradient>`
const poster_html = `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${id}" viewBox="0 0 512 683"><defs>${stops('radial')}${stops('vertical')}${stops('horizontal')}</defs></svg>`
const shadows_html = `<symbol itemid="${shadows_id}" itemscope="" viewbox="0 0 512 683"><rect itemprop="background" width="512" height="683"></rect><path itemprop="light" d="M0 0h10v10z"></path><path itemprop="bold" d="M1 1h5v5z"></path></symbol>`
const sand_html = `<symbol viewbox="0 0 256 341.5" itemid="${sand_id}" itemscope=""><path fill="#3e414c" d="M1 1h4v4z"></path></symbol>`

const base = `<link rel="stylesheet" href="https://realness.online/style.css">\n${poster_base_from_html(
  id,
  {
    poster: poster_html,
    shadows: shadows_html,
    layers: { sand: sand_html }
  }
)}`

describe('html_from_base', () => {
  it('gives the poster its frame and color stops', () => {
    const item = get_item(html_from_base(base, id), id)
    expect(item.viewbox).toBe('0 0 512 683')
    expect(item.radial).toHaveLength(2)
    expect(item.horizontal).toBeTruthy()
  })

  it('gives the shadows each shade path by name', () => {
    const item = get_item(html_from_base(base, shadows_id), shadows_id)
    expect(item.light.getAttribute('d')).toBe('M0 0h10v10z')
    expect(item.bold.getAttribute('d')).toBe('M1 1h5v5z')
    expect(item.regular).toBeUndefined()
    expect(item.background).toBeTruthy()
  })

  it('gives a layer its paths, keeping the resize the vault file records', () => {
    const html = html_from_base(base, sand_id)
    expect(html).toMatch(/d="M1 1h4v4z"/)
    expect(html).toMatch(/translate\(0 0\) scale\(2\)/)
  })

  it('answers null for a layer the poster lacks, or another poster', () => {
    expect(html_from_base(base, '/+15555550100/rocks/1800000000000')).toBe(null)
    expect(html_from_base(base, '/+15555550100/posters/1')).toBe(null)
  })
})
