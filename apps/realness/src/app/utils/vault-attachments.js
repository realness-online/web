/**
 * A note's images that sit beside it in the vault. An image tag cannot send
 * the reader's token, so each one loads through fetch and shows as a blob.
 */

/**
 * The image source names a file beside the note: no scheme, no root, no hash.
 * @param {string} src
 */
const POSTER = /\.svg$/i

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
      const url = URL.createObjectURL(await response.blob())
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
