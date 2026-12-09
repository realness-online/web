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

  it('hands over the words of an answer that came with tool calls', () => {
    const handoff = handoff_of([
      turn('user', 'add the drawings'),
      {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'page' }]
      },
      { role: 'toolResult', content: [{ type: 'text', text: 'saved' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hmm' },
          { type: 'text', text: 'Done, all four are in.' }
        ]
      }
    ])
    expect(handoff).toBe(
      'Earlier in this chat. They asked: add the drawings You answered: Done, all four are in.'
    )
  })

  it('k5: hands over the ask, never the page it was asked on', () => {
    const context = JSON.stringify({
      origin: 'https://realness.online',
      path: '/vault/+16282281824/plans/1794155165537',
      title: 'Planning performance',
      person: '+16282281824'
    })
    const handoff = handoff_of([
      {
        role: 'user',
        content: `${context}\n\nmake the summary keep its context`
      },
      turn('assistant', 'Updated the Summary.')
    ])
    expect(handoff).toBe(
      'Earlier in this chat. They asked: make the summary keep its context You answered: Updated the Summary.'
    )
  })

  it('u2: hands over no earlier handoff, so the note cannot nest itself', () => {
    const handoff = handoff_of([
      { role: 'user', content: 'Earlier in this chat. They asked: old ask' },
      turn('assistant', 'Earlier in this chat. You answered: old answer'),
      turn('user', 'now the voice'),
      turn('assistant', 'Read it back.')
    ])
    expect(handoff).toBe(
      'Earlier in this chat. They asked: now the voice You answered: Read it back.'
    )
  })

  it('u2: stops a long turn at a word, so the note never ends mid-word', () => {
    const long = Array.from({ length: 400 }, (_, at) => `word${at}`).join(' ')
    const handoff = handoff_of([
      turn('user', 'short ask'),
      turn('assistant', long)
    ])
    expect(handoff.length).toBeLessThanOrEqual(1_200)
    expect(handoff).toMatch(/…$/)
    expect(handoff).not.toMatch(/wor…$/)
    expect(handoff).toContain('short ask')
  })

  it('starts from nothing when there is no history', () => {
    expect(handoff_of([])).toBeUndefined()
  })
})
