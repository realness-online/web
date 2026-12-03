import { describe, expect, it } from 'vite-plus/test'
import { CACHE_WINDOW_MS, handoff_of, lapsed } from '@/utils/chat-cache'

const turn = (role, text) => ({ role, content: text })

describe('a lapsed cache', () => {
  it('d8: calls a gap longer than the cache window a lapse', () => {
    expect(lapsed(1_000, 1_000 + CACHE_WINDOW_MS - 1)).toBe(false)
    expect(lapsed(1_000, 1_000 + CACHE_WINDOW_MS)).toBe(true)
    expect(lapsed(undefined, 1_000)).toBe(false)
  })

  it('d8: hands over the last turns, short enough to start again', () => {
    const messages = [
      turn('user', 'first thing'),
      turn('assistant', 'first answer'),
      turn('user', 'make an animation from my most recent thought'),
      turn('assistant', 'I found four posters for you.')
    ]
    const handoff = handoff_of(messages)
    expect(handoff).toContain('make an animation from my most recent thought')
    expect(handoff).toContain('I found four posters for you.')
    expect(handoff.length).toBeLessThanOrEqual(1_200)
  })

  it('starts from nothing when there is no history', () => {
    expect(handoff_of([])).toBeUndefined()
  })
})
