/**
 * 7 sort. Rewrites the poster SVG so each object is its own group of paths, back to front.
 *   node sort.js poster.svg labels.png labels.json sorted.svg
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [poster, label_png, objects_json, out] = process.argv.slice(2)
const bands_png = readFileSync(label_png.replace(/\.png$/, '-bands.png')).toString('base64')
const svg = readFileSync(poster, 'utf8')
const label = readFileSync(label_png).toString('base64')
const objects = readFileSync(objects_json, 'utf8')

const sort = async () => {
  const ns = 'http://www.w3.org/2000/svg'
  const layers = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']
  const bands = ['background', 'midground', 'foreground']
  const pixels = async data => {
    const img = new Image()
    img.src = `data:image/png;base64,${data}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const context = canvas.getContext('2d')
    context.drawImage(img, 0, 0)
    return { img, px: context.getImageData(0, 0, img.width, img.height).data }
  }
  const { img, px } = await pixels(LABEL_DATA)
  const { px: band_px } = await pixels(BANDS_DATA)
  const by_label = new Map(OBJECTS.map(o => [o.mask + 1, o]))
  const rests = Object.fromEntries(bands.map(band => [band, { id: `rest-${band}`, name: 'rest', band }]))
  const el = (tag, attrs = {}) => {
    const node = document.createElementNS(ns, tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    return node
  }
  const owner = path => {
    const box = path.getBBox()
    const votes = new Map()
    const band_votes = [0, 0, 0, 0]
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const point = new DOMPoint(box.x + (box.width * (i + 0.5)) / 7, box.y + (box.height * (j + 0.5)) / 7)
        if (!path.isPointInFill(point)) continue
        const x = Math.min(img.width - 1, point.x | 0)
        const y = Math.min(img.height - 1, point.y | 0)
        const at = (y * img.width + x) * 4
        votes.set(px[at], (votes.get(px[at]) ?? 0) + 1)
        band_votes[band_px[at]] += 1
      }
    const [best] = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0]
    const found = by_label.get(best)
    if (found && found.name !== '?') return found
    return rests[bands[Math.max(0, band_votes.indexOf(Math.max(...band_votes)) - 1)]]
  }
  const groups = new Map()
  for (const layer of layers)
    for (const path of [...document.querySelectorAll(`symbol#${layer} path`)]) {
      const object = owner(path)
      if (!groups.has(object.id)) groups.set(object.id, { object, layers: new Map() })
      const group = groups.get(object.id)
      if (!group.layers.has(layer)) group.layers.set(layer, [])
      group.layers.get(layer).push(path)
    }
  const root = document.querySelector('svg')
  const defs = root.querySelector('defs')
  const top = el('g', { id: 'objects' })
  const band_groups = Object.fromEntries(bands.map(band => [band, el('g', { itemprop: 'band', 'data-band': band })]))
  for (const band of bands) top.append(band_groups[band])
  const ordered = [...groups.values()].sort((a, b) => (a.object.near ?? -1) - (b.object.near ?? -1))
  for (const { object, layers: found } of ordered) {
    const clip = el('mask', { id: `tone-${object.id}`, maskUnits: 'userSpaceOnUse' })
    const cover = el('g', { fill: '#fff', stroke: '#fff', 'stroke-width': '1.5' })
    clip.append(cover)
    const node = el('g', { id: object.id, itemscope: '', itemprop: 'object', 'data-name': object.name })
    if (object.name === 'shadow') node.setAttribute('data-caster', object.caster ?? 'offscreen')
    const tone = el('g', { 'data-layer': 'tone', mask: `url(#tone-${object.id})` })
    tone.append(el('use', { href: '#shadows' }))
    node.append(tone)
    for (const layer of layers) {
      if (!found.has(layer)) continue
      const g = el('g', { 'data-layer': layer, opacity: '0.5' })
      for (const path of found.get(layer)) {
        const copy = path.cloneNode()
        copy.removeAttribute('fill')
        cover.append(copy)
        g.append(path)
      }
      node.append(g)
    }
    defs.append(clip)
    node.setAttribute('data-near', String(object.near ?? 0))
    band_groups[object.band].append(node)
  }
  const cutouts =
    document.querySelector('g.cutouts') ?? document.querySelector(`use[href="#${layers[0]}"]`).parentElement
  for (const layer of layers) {
    document.querySelector(`symbol#${layer}`).remove()
    document.querySelector(`use[href="#${layer}"]`).remove()
  }
  document.querySelector('use[href="#shadows"]:not([data-layer] use)').remove()
  cutouts.append(top)
  return root.outerHTML
}

const page = resolve(out.replace(/\.svg$/, '.html'))
const script = `window.sort = ${sort.toString()}`
  .replace('LABEL_DATA', JSON.stringify(label))
  .replace('BANDS_DATA', JSON.stringify(bands_png))
  .replace('OBJECTS', objects)
writeFileSync(page, `<!doctype html><body style="margin:0">${svg}<script>${script}</script>`)
const browser = (...args) =>
  execFileSync('agent-browser', ['--session', 'sort', ...args], { maxBuffer: 64 * 1024 * 1024 }).toString()
browser('open', pathToFileURL(page).href)
const result = JSON.parse(browser('eval', 'sort()').trim().split('\n').pop())
browser('close')
writeFileSync(
  out,
  result.includes('xmlns=') ? result : result.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
)
const count = name => (result.match(new RegExp(`data-band="${name}"`, 'g')) ?? []).length
console.log(
  JSON.stringify({
    objects: (result.match(/itemprop="object"/g) ?? []).length,
    paths: (result.match(/<path/g) ?? []).length,
    bands: ['background', 'midground', 'foreground'].map(count)
  })
)
