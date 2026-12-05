/**
 * 5 subjects. Proposes subjects: the poster strokes each labeled object covers.
 *   node propose.js poster.svg labels.png labels.json [coverage]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { merge_subjects, read_subjects, suggest_subjects, write_subjects } from './subjects.js'

const require = createRequire(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../artifacts/poster-node/package.json')
)
/** @param {any} input */
const sharp = input => require('sharp')(input)

const [poster, label_png, labels_json, coverage = '0.5'] = process.argv.slice(2)
const svg = readFileSync(poster, 'utf8')
const itemid = /itemid="([^"]+)"/.exec(svg)?.[1]
if (!itemid) throw new Error(`${poster} has no itemid`)
const objects = JSON.parse(readFileSync(labels_json, 'utf8'))
const { data, info } = await sharp(label_png).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
const { width: w, height: h } = info
const masks = objects.map((_, i) => Uint8Array.from(data, v => (v === i + 1 ? 1 : 0)))
const suggested = await suggest_subjects(svg, objects, masks, w, h, { coverage: Number(coverage) })
const proposed = suggested.map(subject => ({ ...subject, by: 'recipe' }))
const existing = itemid ? read_subjects(svg, itemid) : []
const subjects = merge_subjects(existing, proposed)
writeFileSync(poster, write_subjects(svg, itemid, subjects))
const asked = subjects.filter(subject => subject.name === '?').length
console.log('subjects', subjects.length, 'unnamed', asked, 'in', poster)
