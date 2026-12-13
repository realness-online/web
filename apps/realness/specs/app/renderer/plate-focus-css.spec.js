import { readFileSync as read_file_sync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const css = read_file_sync(
  join(import.meta.dirname, '../../../tools/publish/renderer/static/style.css'),
  'utf8'
)

describe('an open plate fills the screen', () => {
  const start = css.indexOf('> .plates > .plate.focused {')
  const rule = css.slice(start, css.indexOf('\n  }\n', start))

  it('outranks the row rules that cap a plate width', () => {
    expect(start).toBeGreaterThan(css.indexOf('&:only-child'))
  })

  it('drops the row size, cap, and hover lift', () => {
    expect(rule).toMatch(/flex:\s*none/)
    expect(rule).toMatch(/max-inline-size:\s*none/)
    expect(rule).toMatch(/transform:\s*none/)
  })
})
