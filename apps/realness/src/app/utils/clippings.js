/** Read the microdata list of waiting clippings and folders. */
export const parse_clippings = html => {
  const page = new DOMParser().parseFromString(html, 'text/html')
  const samples = new Map()
  const folders = [...page.querySelectorAll('[data-folders] li')].map(item => {
    const folder = item.firstChild?.textContent?.trim() ?? ''
    samples.set(
      folder,
      [...item.querySelectorAll('[data-sample]')].map(sample =>
        sample.textContent.trim()
      )
    )
    return folder
  })
  const clippings = [
    ...page.querySelectorAll('article[itemtype="/Clipping"]')
  ].map(article => {
    const field = name =>
      article.querySelector(`[itemprop="${name}"]`)?.textContent.trim() ?? ''
    return {
      itemid: article.getAttribute('itemid') ?? '',
      title: field('name'),
      source: field('url'),
      excerpt: field('text'),
      description: field('description'),
      image: field('image'),
      published: field('datePublished'),
      file: field('file'),
      folder: field('folder'),
      confidence: Number(field('confidence') || 0),
      kind: field('kind')
    }
  })
  return { clippings, folders, samples }
}
