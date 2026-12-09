/**
 * One index piece as a page: machine state in HTML microdata, as every other
 * page here is, one item per version and key.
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
 * The entries a piece's text holds. Anything else reads as no entries, never
 * as a crash.
 * @param {string} text
 * @returns {Record<string, string[]>}
 */
export const entries_of = text => {
  /** @type {Record<string, string[]>} */
  const entries = {}
  for (const { version, key } of read_items(text, 'hash')) {
    if (!version || !key) continue
    entries[version] = [...(entries[version] ?? []), key].sort()
  }
  return entries
}
