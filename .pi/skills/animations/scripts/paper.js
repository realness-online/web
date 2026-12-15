/**
 * Takes the paper out of a traced drawing: drops every path whose fill is light and grey.
 *   node paper.js drawing.svg out.svg [l_min=0.70] [s_max=0.14]
 */
import { readFileSync, writeFileSync } from 'node:fs'
const [src, out, l_min = '0.70', s_max = '0.14'] = process.argv.slice(2)
const svg = readFileSync(src, 'utf8')
const hsl = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    l = (max + min) / 2
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1))
  return { l, s }
}
let removed = 0,
  kept = 0
const result = svg.replace(/<path\b[^>]*?(?:\/>|>[\s\S]*?<\/path>)/g, p => {
  const fill = (p.match(/fill="(#[0-9a-f]{6})"/i) || [])[1]
  if (!fill) {
    kept++
    return p
  }
  const { l, s } = hsl(fill)
  if (l >= +l_min && s <= +s_max) {
    removed++
    return ''
  }
  kept++
  return p
})
writeFileSync(out, result)
console.log({ removed, kept })
