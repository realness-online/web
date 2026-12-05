/**
 * A note's images that sit beside it in the vault. An image tag cannot send
 * the reader's token, so each one loads through fetch and shows as a blob.
 */
import { subject_hue } from '@/use/mask-pen'
import { collect_geology_paths } from '@/utils/geology'
import { read_subjects } from '@/utils/subjects'

const POSTER = /\.svg$/i
const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * A poster with each subject the pen picked drawn as an outline over it, in
 * the subject's own hue, so a plan shows what was picked.
 * @param {string} text the poster file
 * @returns {string}
 */
export const outlined = text => {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const poster = doc.querySelector('svg[itemid]')
  const itemid = poster?.getAttribute('itemid')
  if (!poster || !itemid) return text
  const subjects = read_subjects(poster.outerHTML, /** @type {any} */ (itemid))
  if (!subjects.length) return text
  const paths = new Map(
    collect_geology_paths(doc, /** @type {any} */ (itemid)).map(path => [
      path.key,
      path
    ])
  )
  subjects.forEach((subject, index) => {
    const group = doc.createElementNS(SVG_NS, 'g')
    group.setAttribute('fill', 'none')
    group.setAttribute('stroke', `hsl(${subject_hue(index)} 70% 55%)`)
    group.setAttribute('stroke-width', '2')
    for (const key of subject.keys) {
      const found = paths.get(key)
      if (!found) continue
      const path = doc.createElementNS(SVG_NS, 'path')
      path.setAttribute('d', found.d)
      if (found.transform) path.setAttribute('transform', found.transform)
      group.append(path)
    }
    poster.append(group)
  })
  return new XMLSerializer().serializeToString(doc)
}

/**
 * The image source names a file beside the note: no scheme, no root, no hash.
 * @param {string} src
 */
export const is_beside = src =>
  Boolean(src) && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(src)

/**
 * The note's html with each image beside it swapped for a blob URL. A poster
 * beside a plan also links to the page where the pen edits that file.
 * @param {string} html
 * @param {string} itemid the note's itemid
 * @param {string | null} token
 * @param {string} [note_path] the note's own vault path, which places its folder
 * @returns {Promise<{ html: string, urls: string[] }>}
 */
export const with_attachments = async (html, itemid, token, note_path = '') => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const images = [...doc.querySelectorAll('img[src]')].filter(img =>
    is_beside(img.getAttribute('src') ?? '')
  )
  const urls = await Promise.all(
    images.map(async img => {
      const name = img.getAttribute('src') ?? ''
      const response = await fetch(
        `/v1/vault/attachment?itemid=${encodeURIComponent(itemid)}&name=${encodeURIComponent(name)}`,
        { headers: token ? { authorization: `Bearer ${token}` } : {} }
      )
      if (!response.ok) return ''
      const url = URL.createObjectURL(
        POSTER.test(name)
          ? new Blob([outlined(await response.text())], {
              type: 'image/svg+xml'
            })
          : await response.blob()
      )
      img.setAttribute('src', url)
      if (note_path && POSTER.test(name)) {
        const file = `${note_path.slice(0, note_path.lastIndexOf('/'))}/${name}`
        const page = `/vault/poster?note=${encodeURIComponent(itemid)}&name=${encodeURIComponent(name)}&path=${encodeURIComponent(file)}`
        const link = doc.createElement('a')
        link.setAttribute('href', page)
        link.setAttribute('aria-label', `Edit ${name} with the mask pen`)
        img.replaceWith(link)
        link.append(img)
      }
      return url
    })
  )
  return { html: doc.body.innerHTML, urls: urls.filter(Boolean) }
}
