import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { decide, load_waiting } from '@/utils/waiting'

after_each(() => vi.unstubAllGlobals())

describe('@/utils/waiting', () => {
  it('a5: a person who is not signed in waits for nothing', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await load_waiting(null, null)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a5: the waiting list reads the page for the person', async () => {
    const fetch = vi.fn(async () => ({ ok: false }))
    vi.stubGlobal('fetch', fetch)
    expect(await load_waiting('tok', '/+1628')).toEqual([])
    expect(fetch.mock.calls[0][0]).toBe(
      '/v1/people/+1628/quarantine/Waiting.html'
    )
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Bearer tok')
  })

  it('a5: a verdict posts the change and says whether it was taken', async () => {
    const fetch = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', fetch)
    const taken = await decide('tok', 'approve', { path: 'a.md', at: '1' })
    expect(taken).toBe(true)
    expect(fetch.mock.calls[0][0]).toBe('/v1/quarantine/approve')
    expect(fetch.mock.calls[0][1].method).toBe('POST')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      path: 'a.md',
      at: '1'
    })
  })
})
