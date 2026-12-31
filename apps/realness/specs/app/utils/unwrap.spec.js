import { describe, it, expect } from 'vite-plus/test'
import { unwrap } from '@/utils/unwrap'

describe('unwrap', () => {
  it('joins wrapped lines and keeps paragraphs, lists, and headings apart', () => {
    const text =
      '# The room\n\nOne line\nwrapped.\n\n- an item\n  wrapped\n- next item\n'
    expect(unwrap(text)).toBe(
      '# The room\n\nOne line wrapped.\n\n- an item wrapped\n- next item'
    )
  })
})
