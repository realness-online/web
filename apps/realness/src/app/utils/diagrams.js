/**
 * Plans draw their Mermaid diagrams in the app, not in a build. A note's fenced
 * blocks become `pre.mermaid` first, then Pele mounts them.
 */
/* eslint-disable no-await-in-loop -- one diagram at a time, so a broken one cannot stop the next */

/**
 * Draw every `pre.mermaid` inside a container, one at a time so a diagram with
 * a broken source keeps its own text and the others still draw. Pele loads
 * once, and only when a block needs it.
 * @param {HTMLElement | null | undefined} container
 * @returns {Promise<string[]>} the sources that would not draw
 */
export const draw_diagrams = async container => {
  const blocks = [
    ...(container?.querySelectorAll(/** @type {'pre'} */ ('pre.mermaid')) ?? [])
  ].filter(block => !['drawing', 'drawn'].includes(block.dataset.diagram ?? ''))
  if (!blocks.length) return []
  for (const block of blocks) block.dataset.diagram = 'drawing'
  const [{ draw_diagrams: draw }, { size_diagrams }, pele] = await Promise.all([
    import('#root/tools/publish/renderer/static/scripts/parts.js'),
    import('#root/tools/publish/renderer/static/scripts/plan-diagrams.js'),
    import('pele')
  ])
  const failed = []
  const drawn = []
  for (const block of blocks) {
    const source = block.textContent ?? ''
    const ok = await draw([block], () => Promise.resolve(pele)).then(
      () => true,
      () => false
    )
    block.dataset.diagram = ok ? 'drawn' : 'failed'
    if (ok) {
      drawn.push(block)
      continue
    }
    failed.push(source)
    block.textContent = source
  }
  size_diagrams(drawn)
  return failed
}

/**
 * A note's fenced Mermaid blocks become drawable, the way the plans build
 * writes them.
 * @param {HTMLElement | null | undefined} container
 */
export const mark_diagrams = container => {
  for (const code of container?.querySelectorAll(
    'pre > code.language-mermaid'
  ) ?? []) {
    const pre = code.parentElement
    if (!pre) continue
    pre.className = 'mermaid'
    pre.dataset.diagram = 'pending'
    pre.textContent = code.textContent
  }
}

/**
 * p1: the old index hides the page until its covers are drawn, so raw Mermaid
 * text never shows. Mark the page pending, then ready once the covers draw.
 * @param {Document} document
 */
export const hide_until_drawn = (document = globalThis.document) => {
  if (document && 'diagrams' in document.documentElement.dataset) return
  if (document) document.documentElement.dataset.diagrams = 'pending'
}

/** A cover off screen draws when it arrives, so the wait must end anyway. */
const DIAGRAM_WAIT_MS = 1200

/**
 * Keep the page hidden until every diagram now on it has drawn or failed.
 * A plan cover draws as it arrives, so the raw Mermaid text never shows.
 * @param {ParentNode | null | undefined} [container]
 * @param {{ timeout?: number | null }} [options]
 */
export const reveal_when_drawn = (
  container = globalThis.document,
  { timeout = DIAGRAM_WAIT_MS } = {}
) => {
  if (!container) return
  const blocks = [...container.querySelectorAll('pre.mermaid')]
  const settled = block => Boolean(block.dataset.diagram)
  const observer = new MutationObserver(() => {
    if (blocks.every(settled)) finish()
  })
  const finish = () => {
    clearTimeout(timer)
    observer.disconnect()
    reveal_diagrams()
  }
  const timer =
    timeout === null ? undefined : globalThis.setTimeout(finish, timeout)
  if (blocks.every(settled)) return finish()
  for (const block of blocks)
    observer.observe(block, {
      attributes: true,
      attributeFilter: ['data-diagram']
    })
}

/** @param {Document} document */
export const reveal_diagrams = (document = globalThis.document) => {
  if (document) document.documentElement.dataset.diagrams = 'ready'
}
