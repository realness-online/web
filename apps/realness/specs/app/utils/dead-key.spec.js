import { describe, it, expect, afterEach } from 'vite-plus/test'
import { drop_dead_key_text } from '@/utils/dead-key'

const field = value => {
  const textarea = document.createElement('textarea')
  textarea.value = value
  document.body.append(textarea)
  textarea.setSelectionRange(value.length, value.length)
  return textarea
}

const compose = (textarea, text) => {
  textarea.dispatchEvent(
    new CompositionEvent('compositionstart', { bubbles: true })
  )
  textarea.value += text
  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  )
  textarea.dispatchEvent(
    new CompositionEvent('compositionend', { bubbles: true, data: text })
  )
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('@/utils/dead-key', () => {
  it('takes back the accent a dead-key command types', () => {
    const textarea = field('hello')
    let inputs = 0
    textarea.addEventListener('input', () => inputs++)
    drop_dead_key_text()
    compose(textarea, '`')
    expect(textarea.value).toBe('hello')
    expect(inputs).toBe(1)
  })

  it('leaves later typing alone', () => {
    const textarea = field('')
    drop_dead_key_text()
    compose(textarea, '`')
    compose(textarea, 'é')
    expect(textarea.value).toBe('é')
  })

  it('lets go when no composition follows the command', () => {
    const textarea = field('')
    drop_dead_key_text()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    compose(textarea, 'é')
    expect(textarea.value).toBe('é')
  })
})
