import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import {
  merge_poster_hidden_symbols,
  render_complete_poster_to_canvas
} from '@/utils/poster-canvas'
import { base_parts } from '@/use/base-poster'
import { poster_base_from_html } from '@/utils/poster-base'

const make_figure = ({ with_defs = true, with_symbols = true } = {}) => {
  const figure = document.createElement('figure')
  const svg_root = document.createElement('svg')
  svg_root.setAttribute('itemtype', 'https://schema.org/VisualArtwork')
  figure.appendChild(svg_root)
  if (with_defs) svg_root.innerHTML = '<defs></defs>'
  if (with_symbols) {
    const hidden = document.createElement('svg')
    hidden.setAttribute('data-poster-symbol-defs', '')
    hidden.innerHTML =
      '<symbol id="sym-a"></symbol><symbol id="sym-b"></symbol>'
    figure.appendChild(hidden)
  }
  document.body.appendChild(figure)
  return { figure, svg_root }
}

describe('@/utils/poster-canvas merge_poster_hidden_symbols', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('returns early when the element is not inside a poster figure', () => {
    const svg_root = document.createElement('svg')
    svg_root.setAttribute('itemtype', 'https://schema.org/VisualArtwork')
    document.body.appendChild(svg_root)
    const include = vi.fn()
    merge_poster_hidden_symbols(svg_root, svg_root, include)
    expect(include).not.toHaveBeenCalled()
  })

  it('does nothing when the figure has no hidden symbol defs', () => {
    const { svg_root } = make_figure({ with_symbols: false })
    const include = vi.fn()
    merge_poster_hidden_symbols(svg_root, svg_root, include)
    expect(include).not.toHaveBeenCalled()
  })

  it('does nothing when the clone has no defs node', () => {
    const { svg_root } = make_figure({ with_defs: false })
    const include = vi.fn()
    merge_poster_hidden_symbols(svg_root, svg_root, include)
    expect(include).not.toHaveBeenCalled()
  })

  it('appends cloned symbols when include_symbol returns true', () => {
    const { figure, svg_root } = make_figure()
    const include = vi.fn(() => true)
    merge_poster_hidden_symbols(svg_root, svg_root, include)
    const defs = svg_root.querySelector('defs')
    expect(include).toHaveBeenCalledTimes(2)
    expect(defs.querySelectorAll('symbol')).toHaveLength(2)
    expect(figure.parentNode).not.toBeNull()
  })

  it('skips symbols the include callback rejects', () => {
    const { svg_root } = make_figure()
    const include = vi.fn(id => id === 'sym-b')
    merge_poster_hidden_symbols(svg_root, svg_root, include)
    const defs = svg_root.querySelector('defs')
    const added = [...defs.querySelectorAll('symbol')].map(s => s.id)
    expect(added).toEqual(['sym-b'])
  })
})

describe('@/utils/poster-canvas base shapes', () => {
  const id = '/+15555550100/posters/1800000000000'
  const poster = `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${id}" viewBox="0 0 512 683"></svg>`
  const shadows = `<symbol itemid="/+15555550100/shadows/1800000000000" itemscope="" itemtype="https://realness.online/shadows" viewbox="0 0 512 683"><path itemprop="bold" d="M0 0h10v10z"></path></symbol>`

  it('copies the base shapes as the symbols exports and 3D read', () => {
    const figure = document.createElement('figure')
    const live = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    live.setAttribute('itemtype', 'https://schema.org/VisualArtwork')
    live.setAttribute('itemid', id)
    const parts = base_parts(poster_base_from_html(id, { poster, shadows }))
    const [bold] = parts.shades
    live.innerHTML = `<g data-poster-base>${parts.svg}</g><svg data-poster-effects><g data-outlines><path id="${bold.id}-outline" stroke="url(#paint)" stroke-width="0.5" stroke-dasharray="4, 32"></path></g></svg>`
    figure.append(live)
    document.body.append(figure)
    const clone = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    clone.innerHTML = '<defs></defs>'

    merge_poster_hidden_symbols(clone, live, () => true)

    const symbol = clone.querySelector(':scope > defs > symbol')
    expect(symbol.id).toBe('15555550100-shadows-1800000000000')
    expect(symbol.getAttribute('itemid')).toBe(
      '/+15555550100/shadows/1800000000000'
    )
    expect(
      [...symbol.children].map(child => child.getAttribute('itemprop'))
    ).toEqual(['background', 'bold'])
    const shade = symbol.querySelector('[itemprop="bold"]')
    expect(shade.getAttribute('stroke')).toBe('url(#paint)')
    expect(shade.getAttribute('stroke-dasharray')).toBe('4, 32')
    expect(clone.querySelectorAll(':scope > defs > mask')).toHaveLength(3)
    figure.remove()
  })
})

describe('@/utils/poster-canvas render_complete_poster_to_canvas', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('rasterizes a cloned poster to an offscreen canvas', async () => {
    const draw = vi.fn()
    const canvas = {
      getContext: vi.fn(() => ({ drawImage: draw }))
    }
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(w, h) {
          this.w = w
          this.h = h
        }
        getContext() {
          return { drawImage: draw }
        }
      }
    )
    vi.stubGlobal(
      'Image',
      class {
        set src(v) {
          queueMicrotask(() => this.onload && this.onload())
        }
      }
    )
    const urls = []
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(b => {
        urls.push(b)
        return 'blob:mock'
      }),
      revokeObjectURL: vi.fn()
    })

    const { svg_root } = make_figure()
    const result = await render_complete_poster_to_canvas(svg_root, 100, 50)
    expect(result.w).toBe(100)
    expect(result.h).toBe(50)
    expect(draw).toHaveBeenCalled()
    expect(urls).toHaveLength(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
  })

  it('throws when the 2d context is unavailable', async () => {
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return null
        }
      }
    )
    vi.stubGlobal(
      'Image',
      class {
        set src(v) {
          queueMicrotask(() => this.onload && this.onload())
        }
      }
    )
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:mock'),
      revokeObjectURL: vi.fn()
    })
    const { svg_root } = make_figure()
    await expect(
      render_complete_poster_to_canvas(svg_root, 100, 50)
    ).rejects.toThrow('2d canvas context')
  })
})
