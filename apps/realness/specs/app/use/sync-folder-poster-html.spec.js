import { describe, it, expect, vi } from 'vite-plus/test'
import { get } from 'idb-keyval'
import { poster_html } from '@/use/sync-folder'
import { poster_base_from_html } from '@/utils/poster-base'

vi.mock('@/utils/itemid', async original => ({
  ...(await original()),
  load_from_cache: vi.fn(() => Promise.resolve({ item: null, html: null }))
}))

const id = '/+15555550100/posters/1800000000000'

const poster = `<svg itemscope="" itemtype="https://realness.online/posters" itemid="${id}" viewBox="0 0 512 683"><use itemprop="shadow" href="#x"></use></svg>`

const shadows = `<symbol itemid="/+15555550100/shadows/1800000000000" itemscope="" itemtype="https://realness.online/shadows" viewbox="0 0 512 683"><path itemprop="bold" d="M0 0h10v10z" stroke="url(#b)" stroke-width="0.5"><animate attributename="opacity"></animate></path></symbol>`

const sand = `<symbol viewbox="0 0 512 683" itemid="/+15555550100/sand/1800000000000" itemscope="" itemtype="https://realness.online/cutouts"><path fill="#3e414c" d="M1 1h4v4z"></path></symbol>`

describe('poster_html', () => {
  it('writes the base renderer output from the stored files', async () => {
    const stored = {
      [id]: poster,
      '/+15555550100/shadows/1800000000000': shadows,
      '/+15555550100/sand/1800000000000': sand
    }
    get.mockImplementation(async key => stored[key])
    const html = await poster_html(id)
    expect(html).toBe(
      `${poster_base_from_html(id, { poster, shadows, layers: { sand } })}\n`
    )
    expect(html).not.toMatch(/stroke|<animate/)
    expect(html).toContain('itemprop="sand"')
  })
})
