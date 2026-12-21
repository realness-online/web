import { readFileSync as read_file_sync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

const source = read_file_sync('src/app/components/chat/as-panel.vue', 'utf8')
const phone = source.slice(
  source.indexOf('@media (max-width: (display-begins / 2))')
)

describe('chat panel on phones', () => {
  it('keeps the page tall so the panel reaches the screen bottom', () => {
    expect(phone).toMatch(
      /:root\[data-chat-open\] body \{\s*overflow: visible;/
    )
    expect(phone).not.toMatch(/section#thoughts \{\s*display: none;/)
  })
  it('keeps swipes inside chat from scrolling the page behind', () => {
    expect(phone).toMatch(
      /aside#chat-panel \{\s*overflow: hidden;\s*overscroll-behavior: contain;\s*touch-action: none;/
    )
    expect(phone).toMatch(
      /aside#chat-panel > ol\[data-chat\],[^{]*\{\s*touch-action: pan-y;/
    )
  })
  it('lines the working glow up with the input', () => {
    expect(phone).toMatch(
      /padding: \(base-line \/ 2\) base-line;\s*padding-block-end: \(base-line \* 1\.5\);[\s\S]*?div\.working-border \{\s*inset-block: \(base-line \/ 2\) \(base-line \* 1\.5\);/
    )
  })
  it('leaves the same gap under the input as the nav', () => {
    expect(phone).toMatch(
      /form\[data-chat\] \{[^}]*padding-block-end: \(base-line \* 1\.5\);/
    )
  })
})
