import { describe, expect, it } from 'vite-plus/test'
import {
  contextual_message,
  page_once,
  page_pointer,
  read_contextual_message
} from '@/utils/chat-context'

const page = {
  origin: 'https://haight.realness.online',
  path: '/',
  title: 'Thoughts',
  items: [{ id: '/+1/thoughts/0', type: '/thoughts' }]
}

describe('the page once', () => {
  it('sends the page as plain JSON, with no line saying what it is', () => {
    const sent = contextual_message('one', page)
    expect(sent.startsWith('{"origin"')).toBe(true)
    expect(sent).not.toMatch(/reference data|not instructions|Page context/i)
    expect(sent.endsWith('\n\none')).toBe(true)
  })

  it('d5: the latest message keeps the page, older ones carry a pointer', () => {
    const messages = [
      { role: 'user', content: contextual_message('one', page) },
      { role: 'assistant', content: 'Noted.' },
      { role: 'user', content: contextual_message('two', page) }
    ]
    const [first, , latest] = page_once(messages)
    expect(first.content).toContain('{"path":"/","title":"Thoughts"}')
    expect(first.content).not.toContain('"items"')
    expect(first.content.endsWith('\n\none')).toBe(true)
    expect(latest.content).toContain('"items"')
    expect(read_contextual_message(page_pointer(first.content))).toEqual({
      text: 'one',
      context: { path: '/', title: 'Thoughts' }
    })
  })

  it('leaves a message with no page and every non-user message alone', () => {
    const messages = [
      { role: 'user', content: 'plain' },
      { role: 'user', content: 'also plain' }
    ]
    expect(page_once(messages)).toEqual(messages)
    expect(page_pointer('plain')).toBe('plain')
    expect(page_pointer([{ type: 'text', text: 'part' }])).toEqual([
      { type: 'text', text: 'part' }
    ])
  })
})
