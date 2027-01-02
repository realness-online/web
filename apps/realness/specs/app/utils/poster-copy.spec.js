import { describe, it, expect, vi } from 'vite-plus/test'
import { poster_copy } from '@/utils/poster-copy'
import { note_html } from '#root/src/sync/vault-items.js'

const itemid = '/+1666/posters/1798822800000'
const path = 'Thoughts/2027/01-01 Friday evening/a.html'
const key = `people/+1666/vault/${path}`

const answer = found =>
  vi.fn(async () =>
    found
      ? new Response(note_html({ path: found, text: '' }))
      : new Response('', { status: 404 })
  )

describe('poster_copy', () => {
  it('asks the server for the file once, then reads it through the copy', async () => {
    const fetcher = answer(path)
    const copy = { read_key: vi.fn(async () => '<svg></svg>') }
    const read = poster_copy({ copy, token: async () => null, fetcher })
    expect(await read(itemid)).toBe('<svg></svg>')
    expect(await read(itemid)).toBe('<svg></svg>')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(copy.read_key).toHaveBeenCalledWith(key)
  })

  it('answers null when the vault holds no such poster', async () => {
    const copy = { read_key: vi.fn() }
    const read = poster_copy({
      copy,
      token: async () => null,
      fetcher: answer(null)
    })
    expect(await read(itemid)).toBe(null)
    expect(copy.read_key).not.toHaveBeenCalled()
  })

  it('asks once for many reads at the same time', async () => {
    const fetcher = answer(null)
    const read = poster_copy({
      copy: { read_key: vi.fn() },
      token: async () => null,
      fetcher
    })
    await Promise.all([read(itemid), read(itemid), read(itemid)])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('remembers a missing poster for 30 seconds, then asks again', async () => {
    let time = 0
    const fetcher = answer(null)
    const read = poster_copy({
      copy: { read_key: vi.fn() },
      token: async () => null,
      fetcher,
      now: () => time
    })
    await read(itemid)
    time = 29_000
    await read(itemid)
    expect(fetcher).toHaveBeenCalledTimes(1)
    time = 31_000
    await read(itemid)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('asks again when the known file moved', async () => {
    const moved = 'Thoughts/2027/01-01 Friday evening — cafe/a.html'
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(note_html({ path, text: '' })))
      .mockResolvedValueOnce(new Response(note_html({ path: moved, text: '' })))
    const copy = {
      read_key: vi
        .fn()
        .mockResolvedValueOnce('old')
        .mockRejectedValueOnce(new Error('vault read: 404'))
        .mockResolvedValueOnce('new')
    }
    const read = poster_copy({ copy, token: async () => null, fetcher })
    expect(await read(itemid)).toBe('old')
    expect(await read(itemid)).toBe('new')
    expect(copy.read_key).toHaveBeenLastCalledWith(
      `people/+1666/vault/${moved}`
    )
  })
})
