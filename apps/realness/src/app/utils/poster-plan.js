import { upload } from '@/utils/serverless'

const SVG_NAME = /\.svg$/i
const BESIDE = src => Boolean(src) && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(src)

/**
 * The poster files a note shows, each with the vault path it is saved back to.
 * A poster beside a plan is a copy of a network poster, and the recipe reads
 * that copy, so the pen writes there.
 * @param {string} html the note's html
 * @param {string | null} note_path the note's own vault path, `people/+1/vault/Projects/X/index.md`
 * @returns {{ name: string, path: string }[]}
 */
export const posters_beside = (html, note_path) => {
  if (!note_path || !note_path.includes('/')) return []
  const folder = note_path.slice(0, note_path.lastIndexOf('/'))
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return [...doc.querySelectorAll('img[src]')]
    .map(image => image.getAttribute('src') ?? '')
    .filter(src => SVG_NAME.test(src) && BESIDE(src))
    .map(name => ({ name, path: `${folder}/${name}` }))
}

/** The poster element's own markup, as its file holds it. */
export const poster_svg = element =>
  new XMLSerializer().serializeToString(element)

/**
 * Saves a poster back to the plan's folder, so the recipe reads the shapes the
 * pen picked. The sync store takes the file; the machine writes it to disk.
 * @param {{ path: string, svg: string }} options
 */
export const save_poster_beside = ({ path, svg }) =>
  upload(path, new Blob([svg], { type: 'image/svg+xml' }), {})

/**
 * A note's file where the sync store keeps it: a note path is relative to the
 * person's vault, and a save needs the whole path.
 * @param {string} me the person, as an itemid's first part, `/+1`
 * @param {string} note_path the note's path inside the vault, `Projects/X/index.md`
 * @returns {string}
 */
export const vault_file_path = (me, note_path) =>
  note_path.startsWith('people/') ? note_path : `people${me}/vault/${note_path}`
