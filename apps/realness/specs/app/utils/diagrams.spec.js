/**
 * b2: one broken diagram keeps its own text and the others still draw.
 */
import { afterEach as after_each, expect, it, vi } from 'vite-plus/test'

const draw = vi.fn(async ([node]) => {
  if (node.textContent?.includes('broken')) throw new Error('bad source')
  node.replaceChildren(document.createElement('svg'))
})
const size_diagrams = vi.fn()

vi.mock('#root/tools/publish/renderer/static/scripts/parts.js', () => ({
  draw_diagrams: draw
}))
vi.mock('#root/tools/publish/renderer/static/scripts/plan-diagrams.js', () => ({
  size_diagrams
}))
vi.mock('pele', () => ({ mount: vi.fn() }))

import {
  draw_diagrams,
  hide_until_drawn,
  mark_diagrams,
  reveal_when_drawn
} from '@/utils/diagrams'

after_each(() => {
  draw.mockClear()
  size_diagrams.mockClear()
})

const container = html => {
  const element = document.createElement('article')
  element.innerHTML = html
  return element
}

it('draws every readable diagram and leaves a broken one as text', async () => {
  const page = container(
    '<pre class="mermaid">flowchart LR</pre><pre class="mermaid">broken diagram</pre><pre class="mermaid">flowchart TD</pre>'
  )
  const failed = await draw_diagrams(page)
  expect(failed).toEqual(['broken diagram'])
  const blocks = [...page.querySelectorAll('pre.mermaid')]
  expect(blocks[0].querySelector('svg')).not.toBeNull()
  expect(blocks[1].textContent).toBe('broken diagram')
  expect(blocks[2].querySelector('svg')).not.toBeNull()
  expect(size_diagrams).toHaveBeenCalledWith([blocks[0], blocks[2]])
})

it('draws each diagram once, however often it is asked', async () => {
  const page = container('<pre class="mermaid">flowchart LR</pre>')
  await Promise.all([draw_diagrams(page), draw_diagrams(page)])
  await draw_diagrams(page)
  expect(draw).toHaveBeenCalledTimes(1)
})

it('reads a fenced Mermaid block into a drawable one', () => {
  const page = container(
    '<pre><code class="language-mermaid">flowchart LR</code></pre>'
  )
  mark_diagrams(page)
  const pre = page.querySelector('pre')
  expect(pre?.className).toBe('mermaid')
  expect(pre?.dataset.diagram).toBe('pending')
  expect(pre?.textContent).toBe('flowchart LR')
})

it('marks each block drawn or failed, so nothing waits forever', async () => {
  const page = container(
    '<pre class="mermaid">flowchart LR</pre><pre class="mermaid">broken diagram</pre>'
  )
  await draw_diagrams(page)
  const blocks = [...page.querySelectorAll('pre.mermaid')]
  expect(blocks.map(block => block.dataset.diagram)).toEqual([
    'drawn',
    'failed'
  ])
})

it('keeps the page hidden until every diagram settles', async () => {
  const page = container('<pre class="mermaid">flowchart LR</pre>')
  const block = page.querySelector('pre.mermaid')
  hide_until_drawn()
  expect(document.documentElement.dataset.diagrams).toBe('pending')
  reveal_when_drawn(page, { timeout: null })
  expect(document.documentElement.dataset.diagrams).toBe('pending')
  block.dataset.diagram = 'failed'
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(document.documentElement.dataset.diagrams).toBe('ready')
  delete document.documentElement.dataset.diagrams
})

it('reveals anyway when an off-screen cover never draws', async () => {
  const page = container('<pre class="mermaid">flowchart LR</pre>')
  hide_until_drawn()
  reveal_when_drawn(page, { timeout: 0 })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(document.documentElement.dataset.diagrams).toBe('ready')
  delete document.documentElement.dataset.diagrams
})

it('reveals at once when every diagram has already drawn', () => {
  const page = container('<pre class="mermaid" data-diagram="drawn">x</pre>')
  hide_until_drawn()
  reveal_when_drawn(page, { timeout: null })
  expect(document.documentElement.dataset.diagrams).toBe('ready')
  delete document.documentElement.dataset.diagrams
})
