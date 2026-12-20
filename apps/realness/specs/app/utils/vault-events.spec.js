/**
 * s1: an open view hears a vault write without polling.
 */
import { afterEach as after_each, expect, it, vi } from 'vite-plus/test'
import { read_events, watch_vault } from '@/utils/vault-events'

after_each(() => vi.unstubAllGlobals())

const stream_of = chunks => {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
}

const change = path =>
  `<article itemscope itemtype="/change"><dl><dt>path</dt><dd><span itemprop="path">${path}</span></dd></dl></article>`

it('hands over each path an event names, across chunk boundaries', async () => {
  const seen = []
  await read_events(
    stream_of([
      ': open\n\n',
      `data: ${change('a.md')}\n`,
      `\ndata: ${change('b.md').slice(0, 40)}`,
      `${change('b.md').slice(40)}\n\n`
    ]),
    path => seen.push(path)
  )
  expect(seen).toEqual(['a.md', 'b.md'])
})

it('opens one stream with the reader token, and stops on request', async () => {
  const signals = []
  const fetch = vi.fn(async (url, options) => {
    signals.push(options.signal)
    return {
      ok: true,
      status: 200,
      body: stream_of([`data: ${change('a.md')}\n\n`])
    }
  })
  vi.stubGlobal('fetch', fetch)
  const seen = []
  const stop = await watch_vault(
    path => seen.push(path),
    async () => 'token'
  )
  expect(fetch).toHaveBeenCalledWith('/v1/vault/events', {
    headers: { authorization: 'Bearer token' },
    signal: expect.anything()
  })
  await vi.waitFor(() => expect(seen).toEqual(['a.md']))
  stop()
  expect(signals[0].aborted).toBe(true)
})

it('opens a new stream after a failed response', async () => {
  vi.useFakeTimers()
  try {
    let calls = 0
    const fetch = vi.fn(async () => {
      calls++
      if (calls <= 2) return { ok: false, status: 503, body: null }
      return {
        ok: true,
        status: 200,
        body: stream_of([`data: ${change('b.md')}\n\n`])
      }
    })
    vi.stubGlobal('fetch', fetch)
    const seen = []
    const stop = await watch_vault(
      path => seen.push(path),
      async () => 'token'
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual(['b.md'])
    stop()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetch).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})

it('watches nothing when no one is signed in', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const stop = await watch_vault(
    () => {},
    async () => null
  )
  expect(fetch).not.toHaveBeenCalled()
  stop()
})

it('a hidden view releases the stream and reloads when visible', async () => {
  const original = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  let state = 'visible'
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  })
  const signals = []
  const fetch = vi.fn(async (url, options) => {
    signals.push(options.signal)
    let close
    const body = new ReadableStream({
      start(controller) {
        close = () => controller.close()
        options.signal.addEventListener('abort', close)
      }
    })
    return { ok: true, status: 200, body }
  })
  vi.stubGlobal('fetch', fetch)
  let woke = 0
  const stop = await watch_vault(
    () => {},
    async () => 'token',
    { wake: () => woke++ }
  )
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  state = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(signals[0].aborted).toBe(true))
  expect(fetch).toHaveBeenCalledTimes(1)
  state = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(woke).toBe(1)
  stop()
  if (original) Object.defineProperty(document, 'visibilityState', original)
  else delete document.visibilityState
})
