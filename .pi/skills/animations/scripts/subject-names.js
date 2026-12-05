/**
 * 5 subjects. Names the subjects from the masks and the person's answers in jev.json.
 *   node subject-names.js poster.svg masks.npy names.json [labels.json] [jev.json] [min_px]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { read_npy, write_npy } from './lib.js'
import { apply_subject_shapes, apply_subjects, read_subjects, unnamed_objects } from './subjects.js'

const [poster, masks_file, names_file, labels_file = 'labels.json', jev_file = 'jev.json', min_px = '1500'] =
  process.argv.slice(2)
const svg = readFileSync(poster, 'utf8')
const itemid = /itemid="([^"]+)"/.exec(svg)?.[1]
if (!itemid) throw new Error(`${poster} has no itemid`)
const names = JSON.parse(readFileSync(names_file, 'utf8'))
const { shape, data } = read_npy(masks_file)
const [count, h, w] = shape
const size = h * w
const masks = Array.from({ length: count }, (_, i) => data.subarray(i * size, (i + 1) * size))
const objects = JSON.parse(readFileSync(labels_file, 'utf8'))
const subjects = read_subjects(svg, itemid)
const { names: after, changed } = apply_subjects(names, subjects, objects)
const shaped = await apply_subject_shapes(subjects, objects, svg, masks, w, h)

/** A name Jev answered stays his; only a new one is the pen's. */
const answered = new Map(
  (existsSync(jev_file) ? JSON.parse(readFileSync(jev_file, 'utf8')) : [])
    .filter(answer => (answer.p ?? 0) >= 75)
    .map(answer => [answer.mask, answer.name])
)
for (const mask of changed) if (answered.get(mask) === after[mask].name) after[mask].by = 'jev'

if (shaped.changed.length) {
  const packed = new Uint8Array(count * size)
  shaped.masks.forEach((mask, i) => packed.set(mask, i * size))
  write_npy(masks_file, [count, h, w], packed, '|b1')
  for (const mask of shaped.changed) after[mask].px = shaped.masks[mask].reduce((sum, v) => sum + v, 0)
}
writeFileSync(names_file, JSON.stringify(after, null, 1))

const unnamed = unnamed_objects(
  objects.map(object => ({ ...object, name: after[object.mask].name })),
  Number(min_px)
)
console.log(
  'masks',
  count,
  'named by the pen',
  changed.length,
  'shaped by the pen',
  shaped.changed.length,
  'waiting for a person',
  `[${unnamed.join(', ')}]`
)
if (unnamed.length) {
  console.error(`name these with the mask pen on ${poster}: ${unnamed.join(', ')}`)
  process.exit(2)
}
