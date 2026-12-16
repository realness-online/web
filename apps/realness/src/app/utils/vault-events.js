/**
 * s1: an open view hears a vault write through sync's event stream, and no
 * polling runs when nothing changes.
 */

import { read_change } from '@/utils/vault-items'

/* eslint-disable no-await-in-loop -- a stream is read one chunk at a time */

/**
 * Read a stream of `data: <article itemtype="/change">` events and hand each path over.
 * @param {ReadableStream<Uint8Array>} stream
 * @param {(path: string) => void} on_path
 * @returns {Promise<void>} resolves when the stream ends
 */
export const read_events = async (stream, on_path) => {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    const cut = buffer.lastIndexOf('\n\n')
    if (cut < 0) continue
    const chunk = buffer.slice(0, cut)
    buffer = buffer.slice(cut + 2)
    for (const line of chunk.split('\n')) {
      if (!line.startsWith('data: ')) continue
      const path = read_change(line.slice('data: '.length))
      if (typeof path === 'string') on_path(path)
    }
  }
}

const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * Watch the vault for writes. Resolves to a stop function; calling it closes
 * the stream. A failed or ended stream opens a new one after a backoff. A
 * signed-out reader gets a stop function that does nothing.
 * @param {(path: string) => void} on_path
 * @param {() => Promise<string | null>} token_for the reader's token
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<() => void>}
 */
export const watch_vault = async (on_path, token_for, fetcher = fetch) => {
  let token = await token_for()
  if (!token) return () => {}
  let stopped = false
  /** @type {AbortController | null} */
  let control = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {(() => void) | null} */
  let wake = null
  const stop = () => {
    stopped = true
    if (timer) clearTimeout(timer)
    wake?.()
    control?.abort()
  }
  const wait = ms =>
    new Promise(resolve => {
      wake = () => resolve(undefined)
      timer = setTimeout(resolve, ms)
    })
  const connect = async () => {
    let failures = 0
    while (!stopped) {
      const current = new AbortController()
      control = current
      let opened = false
      try {
        const response = await fetcher('/v1/vault/events', {
          headers: { authorization: `Bearer ${token}` },
          signal: current.signal
        })
        if (response.ok && response.body) {
          opened = true
          failures = 0
          await read_events(response.body, on_path)
        }
      } catch {}
      if (stopped) return
      if (!opened) failures++
      const delay =
        failures > 0
          ? Math.min(RETRY_MIN_MS * (1 + Math.log2(failures)), RETRY_MAX_MS)
          : RETRY_MIN_MS
      await wait(delay)
      if (stopped) return
      /** @type {string | null} */
      let next = null
      try {
        next = await token_for()
      } catch {}
      if (!next) {
        stopped = true
        return
      }
      token = next
    }
  }
  void connect()
  return stop
}
