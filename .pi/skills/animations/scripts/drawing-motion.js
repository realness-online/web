/**
 * a0: motion for a drawing poster, from its own layers. A drawing has no
 * labels, camera, or ground, so each layer's paint is grouped by where it
 * sits, and each group moves gently on its own beat.
 *
 *   node drawing-motion.js in.svg out.svg
 *
 * `in.svg` is a poster as the vault saves it: a `<symbol>` per layer
 * (sediment, sand, gravel, rocks, boulders). `out.svg` is the same poster
 * with CSS keyframes; it plays in any browser.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { mint_itemid } from './itemid.js'

const LAYERS = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']
const GROUPS = 6
const ROUNDS = 20

/** How each layer moves: deep layers breathe, the top ones float. */
const MOTION = {
  sediment: { name: 'breathe', seconds: 9 },
  sand: { name: 'shimmer', seconds: 5 },
  gravel: { name: 'shimmer', seconds: 4 },
  rocks: { name: 'drift', seconds: 7 },
  boulders: { name: 'float', seconds: 6 }
}

const STYLE = `<style>
@keyframes breathe { 0%, 100% { scale: 1 } 50% { scale: 1.012 } }
@keyframes shimmer { 0%, 100% { opacity: 1 } 50% { opacity: 0.72 } }
@keyframes drift { 0%, 100% { translate: 0 0 } 50% { translate: 3px -2px } }
@keyframes float { 0%, 100% { translate: 0 0; rotate: 0deg } 50% { translate: 0 -4px; rotate: 0.6deg } }
.move { animation-timing-function: ease-in-out; animation-iteration-count: infinite; transform-box: view-box }
@media (prefers-reduced-motion: reduce) { .move { animation: none } }
</style>`

/** Where a path starts: the first point of its `d`. */
export const start_of = path => {
  const found = / d="[mM]\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(path)
  return found ? [Number(found[1]), Number(found[2])] : [0, 0]
}

/**
 * Paths grouped by where they start, with each group's center.
 * Seeded from evenly spaced paths, so a run always gives the same groups.
 * @param {Array<[number, number]>} points
 * @param {number} count
 */
export const groups_of = (points, count) => {
  const k = Math.min(count, points.length)
  let centers = Array.from({ length: k }, (_, n) => points[Math.floor((n * points.length) / k)])
  let groups = []
  for (let round = 0; round < ROUNDS; round++) {
    groups = centers.map(() => [])
    points.forEach(([x, y], at) => {
      let best = 0
      centers.forEach(([cx, cy], c) => {
        const [bx, by] = centers[best]
        if ((x - cx) ** 2 + (y - cy) ** 2 < (x - bx) ** 2 + (y - by) ** 2) best = c
      })
      groups[best].push(at)
    })
    centers = groups.map((members, c) =>
      members.length
        ? [
            members.reduce((sum, at) => sum + points[at][0], 0) / members.length,
            members.reduce((sum, at) => sum + points[at][1], 0) / members.length
          ]
        : centers[c]
    )
  }
  return groups.map((members, c) => ({ members, center: centers[c] })).filter(({ members }) => members.length)
}

/** The symbol for one layer, by its name or the id the app gives it. */
const symbol_of = (svg, layer) =>
  new RegExp(`<symbol\\b[^>]*\\bid="(?:[^"]*-)?${layer}(?:-\\d+)?"[^>]*>([\\s\\S]*?)</symbol>`).exec(svg)

/**
 * One layer's paint as moving groups, each on its own delay.
 * @param {string} body the symbol's inner SVG
 * @param {string} layer
 */
export const moving_layer = (body, layer) => {
  const paths = body.match(/<path\b[^>]*?(?:\/>|><\/path>)/g) ?? []
  if (!paths.length) return body
  const { name, seconds } = MOTION[layer]
  return groups_of(paths.map(start_of), GROUPS)
    .map(({ members, center: [x, y] }, n) => {
      const delay = -((n * seconds) / GROUPS).toFixed(2)
      return `<g class="move" style="animation-name: ${name}; animation-duration: ${seconds}s; animation-delay: ${delay}s; transform-origin: ${x.toFixed(0)}px ${y.toFixed(0)}px">${members.map(at => paths[at]).join('')}</g>`
    })
    .join('')
}

/**
 * The poster with every layer in motion.
 * @param {string} svg
 */
export const animate = svg => {
  let out = svg
  let moved = 0
  for (const layer of LAYERS) {
    const found = symbol_of(out, layer)
    if (!found) continue
    const open = found[0].slice(0, found[0].indexOf('>') + 1)
    out = out.replace(found[0], `${open}${moving_layer(found[1], layer)}</symbol>`)
    moved++
  }
  if (!moved) throw new Error('no layer symbols: save the poster from the app first')
  return out.replace(/(<svg\b[^>]*>)/, `$1${STYLE}`)
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [source, out] = process.argv.slice(2)
  if (!source || !out) throw new Error('usage: node drawing-motion.js in.svg out.svg')
  const animated = animate(readFileSync(source, 'utf8'))
  writeFileSync(out, mint_itemid(animated))
  console.log(`motion: ${out}, ${(animated.length / 1024).toFixed(0)} KB`)
}
