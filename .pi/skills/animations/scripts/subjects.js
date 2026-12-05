/**
 * 5 subjects. Library: a mask to stroke keys (layer:index), and subjects read from and written into the SVG.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../artifacts/poster-node/package.json')
)
/** @param {Buffer} input */
const sharp = input => require('sharp')(input)

/** The layers the mask pen picks from, in its order; shadows are tone, not shapes. */
export const LAYERS = ['sediment', 'sand', 'gravel', 'rocks', 'boulders']

const SUBJECT_TYPE = 'https://realness.online/subject'
/** Marks a subject the recipe proposed, so it never overwrites a mask on its own. */
const RECIPE = 'recipe'
const SUBJECT_ATTRIBUTES = /<(g)\b[^>]*\bitemprop="subject"[^>]*>[\s\S]*?<\/g>/g
const PATH_TAG = /<path\b[^>]*>/g

/**
 * The poster's shapes by layer and index, `"<layer>:<index>"` as the mask pen
 * names them: the index counts every path in the layer's symbol.
 * @param {string} svg
 * @returns {{ key: string, d: string, tag: string }[]}
 */
export const read_paths = svg => {
  const paths = []
  for (const layer of LAYERS) {
    const open = svg.indexOf(`<symbol id="${layer}"`)
    if (open < 0) continue
    const body = svg.slice(open, svg.indexOf('</symbol>', open))
    ;[...body.matchAll(PATH_TAG)].forEach((match, index) => {
      const d = /\sd="([^"]*)"/.exec(match[0])?.[1]
      if (d) paths.push({ key: `${layer}:${index}`, d, tag: match[0] })
    })
  }
  return paths
}

/**
 * Only the definitions a silhouette needs: its `<mask>`s. Gradients are left
 * out because every shape is painted white, and they cost 18 ms a shape.
 */
const defs_of = svg => {
  const start = svg.indexOf('<defs')
  if (start < 0) return ''
  const end = svg.indexOf('</defs>', start)
  if (end < 0) return ''
  const masks = [...svg.slice(start, end).matchAll(/<mask\b[^>]*>[\s\S]*?<\/mask>/g)]
  return `<defs>${masks.map(mask => mask[0]).join('')}</defs>`
}

/** A shape as a white silhouette, so only its outline counts. */
const white = tag => (/\/>$/.test(tag) ? tag : `${tag}</path>`).replace(/\sfill="[^"]*"/, ' fill="#fff"')

/**
 * Renders shapes to a mask of the poster's size: 1 where a shape paints.
 * @param {string} svg the poster the shapes come from
 * @param {string[]} tags the shapes' own tags
 * @param {number} w @param {number} h
 * @returns {Promise<Uint8Array>}
 */
const rasterize = async (svg, tags, w, h) => {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs_of(svg)}${tags.map(white).join('')}</svg>`
  const { data } = await sharp(Buffer.from(doc)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 127 ? 1 : 0
  return mask
}

/** A shape's loose box, from every number in its path data; wide, never narrow. */
const loose_box = d => {
  const numbers = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number)
  if (!numbers.length) return null
  return [Math.min(...numbers), Math.min(...numbers), Math.max(...numbers), Math.max(...numbers)]
}

const box_of = (mask, w, h) => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -1,
    y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  return x1 < 0 ? null : [x0, y0, x1, y1]
}

const overlaps = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/**
 * The shapes a mask is mostly made of: for each shape, the share of its
 * painted pixels inside the mask. A subject wins its shapes; the recipe keeps
 * the rest.
 * @param {string} svg @param {Uint8Array} mask @param {number} w @param {number} h
 * @param {{ coverage?: number }} [options]
 * @returns {Promise<string[]>}
 */
export const mask_to_keys = async (svg, mask, w, h, { coverage = 0.5 } = {}) => {
  const area = box_of(mask, w, h)
  if (!area) return []
  const keys = []
  for (const path of read_paths(svg)) {
    const box = loose_box(path.d)
    if (!box || !overlaps(box, area)) continue
    const painted = await rasterize(svg, [path.tag], w, h)
    let inside = 0,
      total = 0
    for (let i = 0; i < w * h; i++) {
      if (!painted[i]) continue
      total++
      inside += mask[i]
    }
    if (total && inside / total >= coverage) keys.push(path.key)
  }
  return keys
}

/**
 * The mask a subject paints: every listed shape together, at the poster's size.
 * @param {string} svg @param {string[]} keys @param {number} w @param {number} h
 * @returns {Promise<Uint8Array>}
 */
export const keys_to_mask = async (svg, keys, w, h) => {
  const wanted = new Set(keys)
  const tags = read_paths(svg)
    .filter(path => wanted.has(path.key))
    .map(path => path.tag)
  if (!tags.length) return new Uint8Array(w * h)
  return rasterize(svg, tags, w, h)
}

const member_text = keys => [...keys].join(' ')

/**
 * The poster's subjects, as the mask pen stored them in its `<metadata>`.
 * @param {string} svg @param {string} itemid
 * @returns {{ id: string, name: string, keys: string[] }[]}
 */
export const read_subjects = (svg, itemid) => {
  const start = svg.indexOf('<metadata')
  const end = svg.indexOf('</metadata>', start)
  if (start < 0 || end < 0) return []
  const metadata = svg.slice(start, end)
  const prefix = `${itemid}/subjects/`
  return [...metadata.matchAll(SUBJECT_ATTRIBUTES)].map(match => {
    const id = /itemid="([^"]*)"/.exec(match[0])?.[1] ?? ''
    const name = /<desc itemprop="name">([\s\S]*?)<\/desc>/.exec(match[0])?.[1] ?? ''
    const members = /<desc itemprop="members">([\s\S]*?)<\/desc>/.exec(match[0])?.[1] ?? ''
    const by = /<desc itemprop="by">([\s\S]*?)<\/desc>/.exec(match[0])?.[1] ?? ''
    return {
      id: id.startsWith(prefix) ? id.slice(prefix.length) : id,
      name,
      by,
      keys: members.split(/\s+/).filter(Boolean)
    }
  })
}

/**
 * The poster with these subjects in its `<metadata>`, replacing any before.
 * @param {string} svg @param {string} itemid
 * @param {{ id: string, name: string, keys: string[] }[]} subjects
 * @returns {string}
 */
export const write_subjects = (svg, itemid, subjects) => {
  const out = svg.replace(SUBJECT_ATTRIBUTES, '').replace(/<metadata>\s*<\/metadata>/g, '')
  if (!subjects.length) return out
  const groups = subjects
    .map(subject => {
      const name = subject.name ?? ''
      const by = subject.by ? `<desc itemprop="by">${subject.by}</desc>` : ''
      return `<g itemprop="subject" itemscope="" itemtype="${SUBJECT_TYPE}" itemid="${itemid}/subjects/${subject.id}"><desc itemprop="name">${name}</desc><desc itemprop="members">${member_text(subject.keys)}</desc>${by}</g>`
    })
    .join('')
  const at = out.indexOf('<metadata')
  if (at >= 0) {
    const close = out.indexOf('</metadata>', at)
    return out.slice(0, close) + groups + out.slice(close)
  }
  const metadata = `<metadata>${groups}</metadata>`
  const last = out.lastIndexOf('</svg>')
  return last < 0 ? out + metadata : out.slice(0, last) + metadata + out.slice(last)
}
/**
 * The subjects the recipe proposes: one per object it found, named as it named
 * them, "?" where a person must decide. The pen then renames and moves shapes.
 * @param {string} svg @param {{ mask: number, id: string, name: string, px: number }[]} objects
 * @param {Uint8Array[]} masks @param {number} w @param {number} h
 * @param {{ coverage?: number, min_px?: number }} [options]
 * @returns {Promise<{ id: string, name: string, keys: string[] }[]>}
 */
export const suggest_subjects = async (svg, objects, masks, w, h, { coverage = 0.5, min_px = 1500 } = {}) => {
  const subjects = []
  for (const object of objects) {
    const named = object.name !== '?'
    if (!named && !(object.px >= min_px)) continue
    const keys = await mask_to_keys(svg, masks[object.mask], w, h, { coverage })
    if (!keys.length) continue
    subjects.push({ id: object.id || String(object.mask), name: object.name, keys })
  }
  return subjects
}

/**
 * The recipe's names, after the pen had its say: a subject carries the id of
 * the object it was proposed for, so a rename lands on that object and no
 * other, however far the person moved its shapes.
 * @param {{ mask: number, name: string, by: string | null, px: number }[]} names
 * @param {{ id: string, name: string, keys: string[] }[]} subjects
 * @param {{ id: string, mask: number }[]} objects
 * @returns {{ names: typeof names, changed: number[] }}
 */
export const apply_subjects = (names, subjects, objects) => {
  const out = names.map(name => ({ ...name }))
  const changed = []
  for (const subject of subjects) {
    if (!subject.id || !subject.name || subject.name === '?') continue
    const object = objects.find(one => one.id === subject.id)
    if (!object) continue
    const name = out.find(one => one.mask === object.mask)
    if (!name || name.name === subject.name) continue
    name.name = subject.name
    name.by = 'pen'
    changed.push(name.mask)
  }
  return { names: out, changed }
}

/**
 * The objects still waiting on a person: no name, big enough to matter.
 * @param {{ mask: number, name: string, px: number }[]} names
 * @param {number} [min_px]
 * @returns {number[]} their mask numbers
 */
export const unnamed_objects = (names, min_px = 1500) =>
  names.filter(name => name.name === '?' && name.px >= min_px).map(name => name.mask)

/**
 * What to write back after proposing: a subject the person has looked at (it
 * has a name) keeps their shapes; a recipe subject is refreshed. A subject with
 * no object behind it is a drawing of theirs, and stays.
 * @param {{ id: string, name: string, keys: string[] }[]} existing
 * @param {{ id: string, name: string, keys: string[] }[]} proposed
 * @returns {{ id: string, name: string, keys: string[] }[]}
 */
export const merge_subjects = (existing, proposed) => {
  const found = new Set(proposed.map(subject => subject.id))
  const mine = subject => subject.by !== RECIPE
  const kept = existing.filter(
    subject => !found.has(subject.id) || mine(subject) || (subject.name && subject.name !== '?')
  )
  const kept_ids = new Set(kept.map(subject => subject.id))
  return [...kept, ...proposed.filter(subject => !kept_ids.has(subject.id))]
}

/**
 * The recipe's masks, after the pen had its say: an object in a subject gets
 * that subject's shapes as its mask, so a shape the person moves leaves one
 * object and joins another.
 * @param {{ id: string, name: string, keys: string[] }[]} subjects
 * @param {{ id: string, mask: number }[]} objects
 * @param {string} svg @param {Uint8Array[]} masks @param {number} w @param {number} h
 * @param {{ min_px?: number }} [options]
 * @returns {Promise<{ masks: Uint8Array[], changed: number[] }>}
 */
export const apply_subject_shapes = async (subjects, objects, svg, masks, w, h, { min_px = 1 } = {}) => {
  const out = masks.slice()
  const changed = []
  for (const subject of subjects) {
    if (!subject.keys?.length || subject.by === RECIPE) continue
    const object = objects.find(one => one.id === subject.id)
    if (!object || !out[object.mask]) continue
    const painted = await keys_to_mask(svg, subject.keys, w, h)
    if (painted.reduce((sum, v) => sum + v, 0) < min_px) continue
    out[object.mask] = painted
    changed.push(object.mask)
  }
  return { masks: out, changed }
}
