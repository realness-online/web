/**
 * One index piece as a page: machine state in HTML microdata, as every other
 * page here is, one item per version and key. A piece written before this
 * change is JSON, and reads once through `entries_of`.
 */
import { item_html, read_items } from '#root/lib/items.js'

const HEAD = `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Index</title></head>
<body><main>
<h1 itemprop="name">Index</h1>
`
const TAIL = `</main></body>
</html>
`

/**
 * A piece as a page, one `/hash` item per key.
 * @param {Record<string, string[]>} entries
 */
export const page_of = entries =>
  HEAD +
  Object.entries(entries)
    .flatMap(([version, keys]) =>
      keys.map(key => item_html('hash', { version, key }))
    )
    .join('') +
  TAIL

/**
 * The entries a piece's text holds: the page this writes, or the JSON a piece
 * written earlier holds. Anything else reads as no entries, never as a crash.
 * @param {string} text
 * @returns {Record<string, string[]>}
 */
export const entries_of = text => {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    const held = JSON.parse(trimmed)
    const legacy = Object.values(held).every(Array.isArray)
    return legacy ? held : {}
  }
  /** @type {Record<string, string[]>} */
  const entries = {}
  for (const { version, key } of read_items(trimmed, 'hash')) {
    if (!version || !key) continue
    entries[version] = [...(entries[version] ?? []), key].sort()
  }
  return entries
}
