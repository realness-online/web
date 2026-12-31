import { describe, expect, it } from 'vitest'
import { paste_label } from '@/utils/chat-paste'

describe('paste_label', () => {
  it('leaves a short message alone', () => {
    expect(paste_label('hello\nthere')).toBe(null)
  })
  it('counts lines past ten', () => {
    expect(paste_label('a\n'.repeat(18) + 'a')).toBe('Pasted text · 19 lines')
  })
  it('counts characters past a thousand', () => {
    expect(paste_label('x'.repeat(1200))).toBe('Pasted text · 1200 characters')
  })
})
