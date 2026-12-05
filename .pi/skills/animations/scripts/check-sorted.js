/**
 * 7 sort. Checks sorted.svg: every object group is present and named.
 *   node check-sorted.js sorted.svg
 */
import { readFileSync } from 'node:fs'

const svg = readFileSync(process.argv[2], 'utf8')
const objects = [...svg.matchAll(/<g id="([^"]+)" itemscope="" itemprop="object"/g)].map(m => m[1])
const layers = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']
const failures = []

if (new Set(objects).size !== objects.length) failures.push('object ids repeat')
if (svg.includes('data-band="rest"')) failures.push('rest sits outside the bands')
if (/<symbol id="(sediment|sand|gravel|rocks|boulders)"/.test(svg)) failures.push('a shape layer is still a symbol')
for (const band of ['background', 'midground', 'foreground'])
  if (!svg.includes(`data-band="${band}"`)) failures.push(`band ${band} missing`)

const body = svg.slice(svg.indexOf('<g id="objects"'))
const shape_paths = body.split(/<g data-layer="(?:sediment|sand|gravel|rocks|boulders)"/).length - 1
if (!shape_paths) failures.push('no geology layers inside objects')
for (const id of objects) {
  const start = body.indexOf(`<g id="${id}"`)
  const next = body.indexOf('itemprop="object"', start + id.length + 30)
  const object = body.slice(start, next === -1 ? undefined : next)
  if (!object.includes('data-layer="tone"')) failures.push(`${id} has no tone`)
  if (!layers.some(layer => object.includes(`data-layer="${layer}"`))) failures.push(`${id} has no geology layer`)
}

console.log(JSON.stringify({ objects: objects.length, failures }))
process.exit(failures.length ? 1 : 0)
