import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import {
  render_svg_layers_to_psd,
  extract_all_layers
} from '@/utils/svg-to-psd'

const { mock_write_psd, mock_merge_symbols } = vi.hoisted(() => ({
  mock_write_psd: vi.fn(() => new ArrayBuffer(8)),
  mock_merge_symbols: vi.fn()
}))

vi.mock('ag-psd', () => ({ writePsd: mock_write_psd }))

vi.mock('@/utils/poster-canvas', () => ({
  merge_poster_hidden_symbols: mock_merge_symbols
}))

vi.mock('@/utils/itemid', () => ({
  as_layer_id: vi.fn((poster_id, layer) => `${poster_id}/${layer}`),
  as_query_id: vi.fn(id => String(id).replace(/\//g, '-')),
  as_fragment_id: vi.fn(id => `#${String(id).replace(/\//g, '-')}`)
}))

const poster_id = '/+14151234356/posters/1720119797893'
const shadow_query_id = `${poster_id}/shadows`.replace(/\//g, '-')

const SVG_NS = 'http://www.w3.org/2000/svg'
const create = (tag, attributes = {}) => {
  const element = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, value)
  return element
}

/**
 * A poster carrying a shadow symbol with every core layer, plus one cutout
 * symbol, which is the shape the exporter reads. Noise elements exercise the
 * clone cleanup.
 */
const make_poster = ({ with_cutouts = true } = {}) => {
  const svg = create('svg', { width: '100', height: '100' })
  svg.setAttribute('viewBox', '0 0 100 50')

  const defs = create('defs')
  const shadows = create('symbol', { id: shadow_query_id })
  for (const name of ['background', 'light', 'regular', 'medium', 'bold']) {
    const path = create('path', {
      itemprop: name,
      stroke: '#000',
      'stroke-opacity': '1'
    })
    if (name === 'light') path.setAttribute('stroke-opacity', '0')
    shadows.appendChild(path)
  }
  defs.appendChild(shadows)

  const hidden = create('g', { style: 'visibility: hidden' })
  const animation = document.createElement('as-animation')
  const lightbar = create('rect', { id: 'lightbar-1' })

  svg.append(defs, hidden, animation, lightbar)

  const shadow_use = create('use', {
    href: `#${shadow_query_id}`,
    itemprop: 'shadows'
  })
  svg.appendChild(shadow_use)

  if (with_cutouts) {
    const cutout_query_id = `${poster_id}/sediment`.replace(/\//g, '-')
    const cutout_symbol = create('symbol', { id: cutout_query_id })
    cutout_symbol.appendChild(
      create('path', { d: 'M0 0 L1 1', 'fill-opacity': '0.5' })
    )
    defs.appendChild(cutout_symbol)
    svg.appendChild(
      create('use', {
        href: `#${cutout_query_id}`,
        itemprop: 'sediment'
      })
    )
  }

  document.body.appendChild(svg)
  return svg
}

/** Each draw onto a stub canvas, as the opacity it was drawn at. */
const drawn_alphas = []

const raster_stubs = () => {
  drawn_alphas.length = 0
  class StubCanvas {
    constructor(width, height) {
      this.width = width
      this.height = height
    }
    getContext() {
      return {
        globalAlpha: 1,
        putImageData: vi.fn(),
        drawImage(source) {
          if (source instanceof StubCanvas) drawn_alphas.push(this.globalAlpha)
        },
        getImageData: vi.fn((_x, _y, width, height) => ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height
        }))
      }
    }
  }
  global.OffscreenCanvas = StubCanvas
  global.XMLSerializer = class {
    serializeToString() {
      return '<svg></svg>'
    }
  }
  global.URL.createObjectURL = vi.fn(() => 'blob:poster')
  global.URL.revokeObjectURL = vi.fn()
  global.Image = class {
    set src(value) {
      this._src = value
      if (this.onload) this.onload()
    }
    get src() {
      return this._src || ''
    }
  }
}

describe('@/utils/svg-to-psd', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mock_write_psd.mockReturnValue(new ArrayBuffer(8))
    raster_stubs()
    document.body.innerHTML = ''
  })

  describe('extract_all_layers', () => {
    it('keeps core layers and one cutout, in file order', async () => {
      const poster = make_poster()

      const layers = await extract_all_layers(poster, poster_id)

      const names = layers.map(layer => layer.name)
      expect(names).toEqual([
        'Background',
        'Light',
        'Regular',
        'Medium',
        'Bold',
        'Sediment'
      ])
      expect(mock_merge_symbols).toHaveBeenCalled()
      expect(layers[0].opacity).toBe(1)
      expect(layers[1].opacity).toBe(0.9)
      expect(layers.at(-1).opacity).toBe(0.5)
      expect(mock_merge_symbols).toHaveBeenCalled()
    })

    it('keeps Edges out of every raster layer', async () => {
      const poster = make_poster()
      poster.appendChild(
        create('g', { 'data-edges': '', 'data-shown': 'true' })
      )
      const seen = []
      global.XMLSerializer = class {
        serializeToString(node) {
          seen.push(node.querySelector?.('g[data-edges]') ?? null)
          return '<svg></svg>'
        }
      }

      await extract_all_layers(poster, poster_id)

      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every(edges => edges === null)).toBe(true)
    })

    it('scales to the given width and keeps the aspect ratio', async () => {
      const poster = make_poster()
      let seen_width

      global.OffscreenCanvas = class {
        constructor(width, height) {
          seen_width = width
          this.height = height
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: vi.fn((_x, _y, width, height) => ({
              data: new Uint8ClampedArray(width * height * 4),
              width,
              height
            }))
          }
        }
      }

      await extract_all_layers(poster, poster_id, 800)

      expect(seen_width).toBe(800)
    })

    it('narrows the raster on iOS', async () => {
      const iphone_agent =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iphone_agent)
      vi.resetModules()
      const { render_svg_layers_to_psd: render_on_ios } =
        await import('@/utils/svg-to-psd')
      const poster = make_poster()

      await render_on_ios(poster, poster_id)

      const psd = mock_write_psd.mock.calls.at(-1)[0]
      expect(psd.width).toBe(1920)
      expect(psd.height).toBe(960)
    })

    it('returns no layers when the poster has neither shadows nor cutouts', async () => {
      const empty = create('svg')
      empty.setAttribute('viewBox', '0 0 10 10')
      document.body.appendChild(empty)

      expect(await extract_all_layers(empty, poster_id)).toEqual([])
    })
  })

  describe('render_svg_layers_to_psd', () => {
    it('writes a PSD with shadow, stroke, and mosaic groups', async () => {
      const poster = make_poster()

      const result = await render_svg_layers_to_psd(poster, poster_id)

      expect(result).toBeInstanceOf(Uint8Array)
      const psd = mock_write_psd.mock.calls[0][0]
      expect(psd.children.map(group => group.name)).toEqual([
        'Shadows',
        'Stroke',
        'Mosaic'
      ])
      expect(psd.children[0].children.map(layer => layer.name)).toContain(
        'Regular'
      )
      expect(psd.children[2].children.map(layer => layer.name)).toEqual([
        'Sediment'
      ])
      expect(mock_merge_symbols).toHaveBeenCalledWith(
        expect.anything(),
        poster,
        expect.any(Function)
      )
    })

    it('draws each layer from the base poster on screen, one part at a time', async () => {
      const drawn = []
      global.XMLSerializer = class {
        serializeToString(node) {
          drawn.push(node)
          return '<svg></svg>'
        }
      }
      const q = shadow_query_id
      document.body.innerHTML = `
        <svg viewBox="0 0 100 50">
          <g data-poster-base>
            <svg viewBox="0 0 100 50">
              <defs><linearGradient id="paint" /></defs>
              <g itemprop="shadows">
                <rect id="${q}-background" data-shade="background" fill-opacity="1" />
                <path id="${q}-light" data-shade="light" d="M0 0h1" fill-opacity="0.9" fill-rule="evenodd" />
                <path id="${q}-bold" data-shade="bold" d="M0 0h2" fill-opacity="0.9" fill-rule="evenodd" />
              </g>
              <g itemprop="layers">
                <g itemprop="sand" opacity="0.5"><path d="M0 0h3" fill-opacity="0.5" /></g>
              </g>
            </svg>
          </g>
          <svg data-poster-effects>
            <g data-outlines>
              <path id="${q}-light-outline" stroke="url(#paint)" stroke-width="0.5" stroke-opacity="0.60" stroke-dasharray="8, 16" />
              <path id="${q}-bold-outline" stroke="url(#paint)" stroke-width="0" stroke-opacity="0" />
            </g>
          </svg>
        </svg>`
      const poster = document.body.querySelector('svg')

      await render_svg_layers_to_psd(poster, poster_id)

      const psd = mock_write_psd.mock.calls[0][0]
      expect(
        psd.children.map(group => [
          group.name,
          group.children.map(layer => layer.name)
        ])
      ).toEqual([
        ['Shadows', ['Background', 'Light', 'Bold']],
        ['Stroke', ['Light Stroke']],
        ['Mosaic', ['Sand']]
      ])
      expect(mock_merge_symbols).not.toHaveBeenCalled()
      const parts = drawn.map(svg =>
        [...svg.querySelectorAll('[data-shade], g[itemprop="sand"]')].map(
          part =>
            part.getAttribute('data-shade') ?? part.getAttribute('itemprop')
        )
      )
      expect(parts).toEqual([
        ['background'],
        ['light'],
        ['bold'],
        ['sand'],
        ['light']
      ])
      expect(drawn[1].querySelector('path').getAttribute('fill-opacity')).toBe(
        '1'
      )
      expect(
        drawn[3].querySelector('g[itemprop="sand"]').getAttribute('opacity')
      ).toBe('1')
      const stroke = drawn[4].querySelector('path')
      expect(stroke.getAttribute('fill')).toBe('none')
      expect(stroke.getAttribute('stroke')).toBe('url(#paint)')
      expect(stroke.getAttribute('stroke-dasharray')).toBe('8, 16')
      expect(drawn[4].querySelector('defs linearGradient')).not.toBeNull()
    })

    it('carries the whole poster as one picture, for Preview and Finder', async () => {
      await render_svg_layers_to_psd(make_poster(), poster_id)

      const [psd, options] = mock_write_psd.mock.calls[0]
      const layers = psd.children.flatMap(group => group.children)
      expect(psd.imageData.width).toBe(psd.width)
      expect(psd.imageData.height).toBe(psd.height)
      expect(drawn_alphas).toEqual(layers.map(layer => layer.opacity))
      expect(options).toEqual({ generateThumbnail: true })
    })

    it('refuses to export a poster with nothing to draw', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const empty = create('svg')
      empty.setAttribute('viewBox', '0 0 10 10')
      document.body.appendChild(empty)

      await expect(render_svg_layers_to_psd(empty, poster_id)).rejects.toThrow(
        'No layers found to export'
      )
      expect(error).toHaveBeenCalledWith(
        '[PSD Generation] No layers found to export'
      )
      error.mockRestore()
    })

    it('omits the stroke group when no stroke layer survives', async () => {
      const poster = make_poster()
      poster
        .querySelector(`symbol[id="${shadow_query_id}"]`)
        .querySelectorAll('[itemprop]')
        .forEach(path => {
          path.setAttribute('stroke', 'none')
          path.setAttribute('fill', 'none')
        })

      await render_svg_layers_to_psd(poster, poster_id)

      const psd = mock_write_psd.mock.calls[0][0]
      expect(psd.children.map(group => group.name)).toEqual([
        'Shadows',
        'Mosaic'
      ])
    })
  })
})
