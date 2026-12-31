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
  types: { '/thoughts': 1 }
}

describe('the page once', () => {
  it('b1: sends the page as Schema.org microdata HTML, with no line saying what it is', () => {
    const sent = contextual_message('one', page)
    expect(
      sent.startsWith(
        '<article itemscope itemtype="https://schema.org/WebPage"'
      )
    ).toBe(true)
    expect(sent).toContain('<dd itemprop="title">Thoughts</dd>')
    expect(sent).toContain('<dd itemprop="path">/</dd>')
    expect(sent).toContain('\n    <dt>path</dt>\n    <dd itemprop="path">')
    expect(sent).not.toContain('{"origin"')
    expect(sent).not.toMatch(/reference data|not instructions|Page context/i)
    expect(sent.endsWith('\n\none')).toBe(true)
  })

  it('b4: reads an old JSON turn and a new microdata turn alike', () => {
    const old = '{"path":"/","title":"Thoughts"}\n\nold ask'
    expect(read_contextual_message(old)).toEqual({
      text: 'old ask',
      context: { path: '/', title: 'Thoughts' }
    })
    const fresh = contextual_message('new ask', page)
    expect(read_contextual_message(fresh)).toEqual({
      text: 'new ask',
      context: page
    })
  })

  it('d5: the latest message keeps the page, older ones carry a pointer', () => {
    const messages = [
      { role: 'user', content: contextual_message('one', page) },
      { role: 'assistant', content: 'Noted.' },
      { role: 'user', content: contextual_message('two', page) }
    ]
    const [first, , latest] = page_once(messages)
    expect(first.content).toContain('<dd itemprop="path">/</dd>')
    expect(first.content).toContain('<dd itemprop="title">Thoughts</dd>')
    expect(first.content).not.toContain('itemprop="types"')
    expect(first.content.endsWith('\n\none')).toBe(true)
    expect(latest.content).toContain('itemprop="types"')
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
