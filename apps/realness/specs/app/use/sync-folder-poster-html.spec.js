import { describe, it, expect } from 'vite-plus/test'
import { poster_html } from '@/use/sync-folder'

const ns = 'http://www.w3.org/2000/svg'

describe('poster_html', () => {
  it('writes one svg with no edges or animation', () => {
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('itemid', '/+1/posters/1')
    const edges = document.createElementNS(ns, 'g')
    edges.setAttribute('data-edges', '')
    const animate = document.createElementNS(ns, 'animate')
    const defs = document.createElementNS(ns, 'defs')
    const symbol = document.createElementNS(ns, 'symbol')
    symbol.setAttribute('id', 'shadows')
    symbol.setAttribute('itemid', '/+1/shadows/1')
    const path = document.createElementNS(ns, 'path')
    symbol.append(path)
    defs.append(symbol)
    svg.append(edges, animate, defs)
    document.body.append(svg)
    const html = poster_html(svg)
    svg.remove()
    expect(html.match(/<svg/g)?.length).toBe(1)
    expect(html).not.toContain('data-edges')
    expect(html).not.toContain('<animate')
    expect(html).not.toContain('/+1/shadows/1')
    expect(html).toContain('id="shadows"')
  })
})
