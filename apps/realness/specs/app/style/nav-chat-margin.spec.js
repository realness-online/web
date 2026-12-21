import { readFileSync as read_file_sync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const source = read_file_sync(
  join(import.meta.dirname, '../../../src/app/components/site-nav.vue'),
  'utf8'
)

describe('the phone nav keeps one gap between icons', () => {
  const start = source.indexOf('@media (max-width: 40rem)')
  const mobile = source.slice(start, source.indexOf('</style>', start))

  it('gives the chat chevron the half line the nav gap gives up', () => {
    const rule = mobile.slice(
      mobile.indexOf('& > button[data-chat-toggle]'),
      mobile.indexOf('}', mobile.indexOf('& > button[data-chat-toggle]'))
    )
    expect(mobile).toContain('& > button[data-chat-toggle]')
    expect(rule).toMatch(
      /margin-inline-end:\s*calc\(var\(--base-line\) \* 0\.5\)/
    )
  })
})
