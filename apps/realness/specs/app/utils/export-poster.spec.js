import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import {
  build_download_svg,
  build_vault_svg,
  get_filename_for_poster,
  prepare_poster_svg_for_3d,
  revalidate_poster_files,
  wait_for_poster_export_ready
} from '@/utils/export-poster'
import { geology_layers } from '@/use/poster'

vi.mock('@/utils/poster-canvas', () => ({
  merge_poster_hidden_symbols: vi.fn()
}))

vi.mock('@/utils/itemid', () => ({
  as_created_at: vi.fn(() => 1720119797893),
  as_author: vi.fn(id => `/${String(id).split('/')[1]}`),
  load: vi.fn(() => Promise.resolve({ name: 'Ada' })),
  as_layer_id: vi.fn((itemid, layer) => `${itemid}/${layer}`),
  load_from_cache: vi.fn(() => Promise.resolve({ html: null }))
}))

vi.mock('@/utils/date', () => ({
  as_day_time_of_day_for_filename: vi.fn(() => 'Monday morning, May 18')
}))

const make_svg = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('itemtype', '/posters')
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs')
  const hidden = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  hidden.setAttribute('style', 'visibility: hidden')
  const animation = document.createElement('as-animation')
  const stop = document.createElementNS('http://www.w3.org/2000/svg', 'stop')
  stop.setAttribute('id', 'layer-old')
  stop.setAttribute('itemprop', 'shadow')
  stop.setAttribute('stop-color', '#336699')
  svg.append(defs, hidden, animation, stop)
  return svg
}

describe('@/utils/export-poster', () => {
  describe('build_download_svg', () => {
    it('clones svg, strips hidden nodes and vue animation tags', () => {
      const source = make_svg()
      const result = build_download_svg(source)

      expect(result).not.toBe(source)
      expect(result.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg')
      expect(result.querySelector('[style*="visibility: hidden"]')).toBeNull()
      expect(result.querySelector('as-animation')).toBeNull()
      expect(result.querySelector('#shadow')).not.toBeNull()
    })

    it('hex-encodes gradient stops so SVG-import tools read them', () => {
      const source = make_svg()
      const stop = source.querySelector('stop')
      stop?.setAttribute('stop-color', 'oklch(0.55 0.12 240)')
      const result = build_download_svg(source)

      expect(result.querySelector('stop')?.getAttribute('stop-color')).toMatch(
        /^#/
      )
    })

    it('hex-encodes hsl gradient stops too', () => {
      const source = make_svg()
      const stop = source.querySelector('stop')
      stop?.setAttribute('stop-color', 'hsla(84, 2%, 44%, 1.00)')
      const result = build_download_svg(source)

      expect(result.querySelector('stop')?.getAttribute('stop-color')).toMatch(
        /^#/
      )
    })

    it('leaves an empty stop-color alone', () => {
      const source = make_svg()
      const stop = source.querySelector('stop')
      stop?.setAttribute('stop-color', '')
      const result = build_download_svg(source)

      expect(result.querySelector('stop')?.getAttribute('stop-color')).toBe('')
    })

    it('folds inline --layer-opacity into an explicit opacity', () => {
      const source = make_svg()
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
      use.setAttribute('itemprop', 'boulders')
      use.setAttribute('style', '--layer-opacity: 0.5; visibility: visible')
      source.appendChild(use)

      const result = build_download_svg(source)
      const exported = result.querySelector('use[itemprop="boulders"]')

      expect(exported?.style.opacity).toBe('0.5')
      expect(exported?.getAttribute('style')).not.toContain('--layer-opacity')
    })

    it('strips composition grid overlay from exports', () => {
      const source = make_svg()
      const grid = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      grid.setAttribute('data-grid-overlay', '')
      grid.innerHTML = '<line x1="0" y1="10" x2="100" y2="10"></line>'
      source.appendChild(grid)

      const result = build_download_svg(source)

      expect(result.querySelector('g[data-grid-overlay]')).toBeNull()
    })
  })

  it('drops Edges that are turned off and their flow animations', () => {
    const ns = 'http://www.w3.org/2000/svg'
    const source = make_svg()
    const shown = document.createElementNS(ns, 'g')
    shown.setAttribute('data-edges', '')
    shown.setAttribute('data-shown', 'true')
    const hidden = document.createElementNS(ns, 'g')
    hidden.setAttribute('data-edges', '')
    hidden.setAttribute('data-shown', 'false')
    const flow = document.createElementNS(ns, 'animate')
    flow.setAttribute('itemprop', 'edges')
    source.append(shown, hidden, flow)

    const result = build_download_svg(source)

    expect(result.querySelectorAll('g[data-edges]')).toHaveLength(1)
    expect(
      result.querySelector('g[data-edges]').getAttribute('data-shown')
    ).toBe('true')
    expect(result.querySelector('animate[itemprop="edges"]')).toBeNull()
  })

  describe('build_vault_svg', () => {
    it('turns layer symbols into itemprop groups of the poster item', () => {
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns, 'svg')
      svg.setAttribute('itemscope', '')
      svg.setAttribute('itemid', '/+1/posters/1')
      const use = document.createElementNS(ns, 'use')
      use.setAttribute('itemprop', 'shadow')
      use.setAttribute('href', '#shadows')
      const defs = document.createElementNS(ns, 'defs')
      const symbol = document.createElementNS(ns, 'symbol')
      symbol.setAttribute('id', 'shadows')
      symbol.setAttribute('itemscope', '')
      symbol.setAttribute('itemid', '/+1/shadows/1')
      const path = document.createElementNS(ns, 'path')
      path.setAttribute('itemprop', 'light')
      symbol.append(path)
      defs.append(symbol)
      svg.append(use, defs)
      const result = build_vault_svg(svg)
      expect(result.querySelector('symbol')).toBeNull()
      expect(result.getAttribute('itemid')).toBe('/+1/posters/1')
      expect(result.querySelectorAll('[itemid]')).toHaveLength(0)
      const group = result.querySelector('defs > g#shadows')
      expect(group.getAttribute('itemprop')).toBe('shadows')
      expect(group.hasAttribute('itemscope')).toBe(true)
      expect(
        result.querySelector('[itemprop="shadows"] > [itemprop="light"]')
      ).not.toBeNull()
      expect(result.querySelector('use').hasAttribute('itemprop')).toBe(false)
      expect(result.querySelector('use').getAttribute('href')).toBe('#shadows')
    })

    it('keeps a layer at its scale when its viewBox differs', () => {
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns, 'svg')
      svg.setAttribute('viewBox', '0 0 512 683')
      const defs = document.createElementNS(ns, 'defs')
      const symbol = document.createElementNS(ns, 'symbol')
      symbol.setAttribute('id', 'sand')
      symbol.setAttribute('itemid', '/+1/sand/1')
      symbol.setAttribute('viewBox', '0 0 1024 1366')
      defs.append(symbol)
      svg.append(defs)
      const result = build_vault_svg(svg)
      expect(result.querySelector('g#sand').getAttribute('transform')).toBe(
        'translate(0 0) scale(0.5)'
      )
    })

    it('leaves out edges and animations', () => {
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns, 'svg')
      const edges = document.createElementNS(ns, 'g')
      edges.setAttribute('data-edges', '')
      edges.setAttribute('data-shown', 'true')
      const animate = document.createElementNS(ns, 'animate')
      animate.setAttribute('attributeName', 'd')
      svg.append(edges, animate, document.createElementNS(ns, 'defs'))
      document.body.append(svg)
      const result = build_vault_svg(svg)
      svg.remove()
      expect(result.querySelector('[data-edges]')).toBeNull()
      expect(result.querySelector('animate')).toBeNull()
    })

    it('writes styles from the page into the file', () => {
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns, 'svg')
      const path = document.createElementNS(ns, 'path')
      path.style.opacity = '0.5'
      svg.append(path, document.createElementNS(ns, 'defs'))
      document.body.append(svg)
      const result = build_vault_svg(svg)
      svg.remove()
      expect(result.querySelector('path').getAttribute('opacity')).toBe('0.5')
    })
  })

  describe('get_filename_for_poster', () => {
    it('includes creator name when load returns a person', async () => {
      const itemid = /** @type {import('@/types').Id} */ (
        '/+15551234567/posters/1720119797893'
      )
      const name = await get_filename_for_poster(itemid, 'svg')
      expect(name).toContain('Ada @')
      expect(name).toContain('.svg')
    })

    it('falls back when created_at is missing', async () => {
      const { as_created_at } = await import('@/utils/itemid')
      as_created_at.mockReturnValueOnce(null)
      const name = await get_filename_for_poster(
        /** @type {import('@/types').Id} */ ('/+1/posters/x'),
        'png'
      )
      expect(name).toBe('poster.png')
    })

    it('omits the creator when load returns no named person', async () => {
      const { load } = await import('@/utils/itemid')
      load.mockResolvedValueOnce(null)
      const name = await get_filename_for_poster(
        /** @type {import('@/types').Id} */ (
          '/+15551234567/posters/1720119797893'
        ),
        'svg'
      )
      expect(name).toContain('Monday morning')
      expect(name).toContain('1720119797893.svg')
      expect(name).not.toContain('@')
    })
  })

  describe('revalidate_poster_files', () => {
    it('drops missing-on-server rows for the poster and its layers', async () => {
      const { get, set } = await import('idb-keyval')
      const missing = { updated: null, customMetadata: { hash: null } }
      const kept = { updated: '2026-01-01', customMetadata: { hash: 'abc' } }
      get.mockImplementation(async key =>
        key === 'sync:index'
          ? {
              '/+1/posters/9': missing,
              '/+1/posters/9/sediment': missing,
              '/+1/posters/8': kept
            }
          : undefined
      )

      await revalidate_poster_files(
        /** @type {import('@/types').Id} */ ('/+1/posters/9')
      )

      expect(set).toHaveBeenCalledWith('sync:index', { '/+1/posters/8': kept })
      get.mockReset()
    })

    it('drops cached poster directories so archive paths re-resolve', async () => {
      const { get, keys, del } = await import('idb-keyval')
      const missing = { updated: null, customMetadata: { hash: null } }
      get.mockImplementation(async key =>
        key === 'sync:index' ? { '/+1/posters/9': missing } : undefined
      )
      keys.mockResolvedValue([
        '/+1/posters/',
        '/+1/posters/1234/',
        '/+1/posters/archive-map/',
        '/+1/posters/9',
        '/+1/statements/'
      ])

      await revalidate_poster_files(
        /** @type {import('@/types').Id} */ ('/+1/posters/9')
      )

      expect(del).toHaveBeenCalledWith('/+1/posters/')
      expect(del).toHaveBeenCalledWith('/+1/posters/1234/')
      expect(del).toHaveBeenCalledWith('/+1/posters/archive-map/')
      expect(del).not.toHaveBeenCalledWith('/+1/posters/9')
      expect(del).not.toHaveBeenCalledWith('/+1/statements/')
      get.mockReset()
      keys.mockReset()
    })
  })

  describe('prepare_poster_svg_for_3d', () => {
    it('returns serialized svg without symbol defs when figure is missing', async () => {
      const svg = make_svg()
      const out = await prepare_poster_svg_for_3d(
        svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1'),
        { wait_for_symbols: false }
      )
      expect(out).toContain('<svg')
      expect(out).not.toContain('as-animation')
    })

    it('clones geology symbols into defs when figure provides them', async () => {
      const figure = document.createElement('figure')
      const poster_svg = make_svg()
      const symbol_defs = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      )
      symbol_defs.setAttribute('data-poster-symbol-defs', '')
      const layer = geology_layers[0]
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.setAttribute('itemid', `/+1/posters/1/${layer}`)
      symbol.innerHTML = '<path d="M0 0 L1 1" />'
      symbol_defs.appendChild(symbol)
      figure.append(poster_svg, symbol_defs)
      document.body.append(figure)

      const out = await prepare_poster_svg_for_3d(
        poster_svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1'),
        { wait_for_symbols: false }
      )

      expect(out).toContain(`id="${layer}"`)
    })

    it('waits for an expected cutout symbol to mount before serializing', async () => {
      const { as_created_at } = await import('@/utils/itemid')
      const { get } = await import('idb-keyval')
      as_created_at.mockImplementation(() => 1767138344992)
      get.mockImplementation(async key =>
        String(key).endsWith('/boulders') ? '<path d="M0 0" />' : undefined
      )

      const figure = document.createElement('figure')
      const poster_svg = make_svg()
      const symbol_defs = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      )
      symbol_defs.setAttribute('data-poster-symbol-defs', '')
      figure.append(poster_svg, symbol_defs)
      document.body.append(figure)

      let mounted_late = false
      const prepared = prepare_poster_svg_for_3d(
        poster_svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1767138344992')
      )

      requestAnimationFrame(() => {
        const symbol = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'symbol'
        )
        symbol.setAttribute('itemid', '/+1/posters/1767138344992/boulders')
        symbol.innerHTML = '<path d="M0 0 L1 1" />'
        symbol_defs.appendChild(symbol)
        mounted_late = true
      })

      const out = await prepared
      expect(mounted_late).toBe(true)
      expect(out).toContain('id="boulders"')

      as_created_at.mockImplementation(() => 1720119797893)
      get.mockReset()
    })

    it('waits for shadow background fill before serializing', async () => {
      const figure = document.createElement('figure')
      const poster_svg = make_svg()
      const symbol_defs = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      )
      symbol_defs.setAttribute('data-poster-symbol-defs', '')
      const shadow_symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      shadow_symbol.setAttribute('itemid', '/+1/posters/1/shadows')
      const background = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'rect'
      )
      background.setAttribute('itemprop', 'background')
      shadow_symbol.appendChild(background)
      symbol_defs.appendChild(shadow_symbol)
      figure.append(poster_svg, symbol_defs)
      document.body.append(figure)

      let fill_set = false
      const prepared = prepare_poster_svg_for_3d(
        poster_svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1')
      )

      requestAnimationFrame(() => {
        background.setAttribute('fill', 'url(#radial-background)')
        fill_set = true
      })

      await prepared
      expect(fill_set).toBe(true)
    })
  })

  describe('wait_for_poster_export_ready', () => {
    const with_symbol_defs = () => {
      const figure = document.createElement('figure')
      const poster_svg = make_svg()
      const symbol_defs = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      )
      symbol_defs.setAttribute('data-poster-symbol-defs', '')
      figure.append(poster_svg, symbol_defs)
      document.body.append(figure)
      return { poster_svg, symbol_defs }
    }

    it('resolves at once when the poster has no symbol defs beside it', async () => {
      const svg = make_svg()

      await expect(
        wait_for_poster_export_ready(
          svg,
          /** @type {import('@/types').Id} */ ('/+1/posters/1')
        )
      ).resolves.toBeUndefined()
    })

    it('waits for a geology symbol that is present but still empty', async () => {
      const { poster_svg, symbol_defs } = with_symbol_defs()
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.setAttribute('itemid', '/+1/posters/1/sediment')
      symbol_defs.appendChild(symbol)

      let filled = false
      const ready = wait_for_poster_export_ready(
        poster_svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1')
      )
      requestAnimationFrame(() => {
        symbol.innerHTML = '<path d="M0 0 L1 1" />'
        filled = true
      })

      await ready
      expect(filled).toBe(true)
    })

    it('rejects when a symbol never gains content', async () => {
      vi.useFakeTimers()
      const { poster_svg, symbol_defs } = with_symbol_defs()
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.setAttribute('itemid', '/+1/posters/1/boulders')
      symbol_defs.appendChild(symbol)

      const ready = wait_for_poster_export_ready(
        poster_svg,
        /** @type {import('@/types').Id} */ ('/+1/posters/1')
      )
      const settled = expect(ready).rejects.toThrow(
        'Timeout waiting for poster symbol'
      )
      await vi.advanceTimersByTimeAsync(16000)
      await settled
      vi.useRealTimers()
    })
  })

  describe('id normalization for download', () => {
    it('names a layer symbol for its itemprop', () => {
      const source = make_svg()
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.setAttribute('id', 'a-long-runtime-id')
      symbol.setAttribute('itemprop', 'regular')
      source.append(symbol)

      const result = build_download_svg(source)

      expect(result.querySelector('symbol[id="regular"]')).not.toBeNull()
      expect(result.querySelector('[id="a-long-runtime-id"]')).toBeNull()
    })

    it('names a layer element for the layer in its itemid', () => {
      const source = make_svg()
      const mask = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'mask'
      )
      mask.setAttribute('id', 'mask-a-long-runtime-id')
      mask.setAttribute('itemid', '/+1/sediment/9')
      source.append(mask)

      const result = build_download_svg(source)

      expect(result.querySelector('mask[id="sediment"]')).not.toBeNull()
    })

    it('points url() references at the renamed layer', () => {
      const source = make_svg()
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.setAttribute('id', 'a-long-runtime-id')
      symbol.setAttribute('itemprop', 'regular')
      const path = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'path'
      )
      path.setAttribute('fill', 'url(#a-long-runtime-id)')
      source.append(symbol, path)

      const result = build_download_svg(source)

      expect(result.querySelector('path')?.getAttribute('fill')).toBe(
        'url(#regular)'
      )
    })

    it('points a shadow use at the renamed shadows symbol', () => {
      const source = make_svg()
      const shadow = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      shadow.setAttribute('id', 'runtime-shadow-id')
      shadow.setAttribute('itemid', '/+1/shadows/9')
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
      use.setAttribute('href', '#runtime-shadow-id')
      use.setAttribute('itemprop', 'shadow')
      source.append(shadow, use)

      const result = build_download_svg(source)

      expect(result.querySelector('symbol[id="shadows"]')).not.toBeNull()
      expect(result.querySelector('use')?.getAttribute('href')).toBe('#shadows')
    })

    it('leaves an id that carries no layer meaning alone', () => {
      const source = make_svg()
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      group.setAttribute('id', 'clip-path-1')
      source.append(group)

      const result = build_download_svg(source)

      expect(result.querySelector('g[id="clip-path-1"]')).not.toBeNull()
    })
  })
})
