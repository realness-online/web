import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'

const id = '/+15555550100/posters/1800000000000'
const shadows = '/+15555550100/shadows/1800000000000'
const file = `<link rel="stylesheet" href="https://realness.online/style.css">
<svg xmlns="http://www.w3.org/2000/svg" itemscope="" itemid="${id}" viewBox="0 0 512 683"><g itemprop="shadows"><path data-shade="light" d="M0 0"/></g></svg>`

vi.mock('@/utils/storage-mode', () => ({
  vault_poster: vi.fn(async () => file)
}))
vi.mock('idb-keyval', () => ({
  get: vi.fn(async () => null),
  set: vi.fn(),
  del: vi.fn(),
  keys: vi.fn(async () => [])
}))

describe('n3: load reads posters from the vault', () => {
  const fetch_spy = vi.fn()
  beforeEach(() => {
    fetch_spy.mockClear()
    vi.stubGlobal('fetch', fetch_spy)
  })

  it('opens another person’s poster (feeds, profiles, avatars, old links)', async () => {
    const { load } = await import('@/utils/itemid')
    const item = await load(id, '/+19999999999')
    expect(item?.viewbox).toBe('0 0 512 683')
    expect(fetch_spy).not.toHaveBeenCalled()
  })

  it('opens my own poster (Thoughts)', async () => {
    const { load } = await import('@/utils/itemid')
    const item = await load(id, '/+15555550100')
    expect(item?.viewbox).toBe('0 0 512 683')
    expect(fetch_spy).not.toHaveBeenCalled()
  })

  it('opens the poster’s shadows', async () => {
    const { load } = await import('@/utils/itemid')
    const item = await load(shadows, '/+19999999999')
    expect(item?.light?.getAttribute('d')).toBe('M0 0')
    expect(fetch_spy).not.toHaveBeenCalled()
  })
})
