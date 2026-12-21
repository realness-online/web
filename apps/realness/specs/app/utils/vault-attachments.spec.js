/**
 * A note's images beside it load with the reader's token and show as blobs.
 */
import { afterEach as after_each, expect, it, vi } from 'vite-plus/test'
import {
  is_beside,
  outlined,
  with_attachments
} from '@/utils/vault-attachments'

after_each(() => vi.unstubAllGlobals())

it('knows an image beside the note from one elsewhere', () => {
  expect(is_beside('poster-1.jpg')).toBe(true)
  expect(is_beside('shots/a.png')).toBe(true)
  expect(is_beside('https://example.com/a.png')).toBe(false)
  expect(is_beside('data:image/png;base64,AA')).toBe(false)
  expect(is_beside('/icons.svg')).toBe(false)
  expect(is_beside('')).toBe(false)
})

it('loads each image beside the note with the token, and leaves the rest', async () => {
  const fetch = vi.fn(async () => new Response(new Blob(['x'])))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:one' })
  )
  const { html, urls } = await with_attachments(
    '<p><img src="a.jpg" alt="A"><img src="https://x.test/b.png" alt="B"></p>',
    '/+1555/projects/1',
    'token'
  )
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith(
    '/v1/vault/attachment?itemid=%2F%2B1555%2Fprojects%2F1&name=a.jpg',
    { headers: { authorization: 'Bearer token' } }
  )
  expect(html).toContain('src="blob:one"')
  expect(html).toContain('src="https://x.test/b.png"')
  expect(urls).toEqual(['blob:one'])
})

it('links a poster beside a plan to the page that edits its file', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Blob(['x'])))
  )
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:one' })
  )
  const { html } = await with_attachments(
    '<img src="poster.svg" alt="Poster">',
    '/+1555/projects/1',
    'token',
    'people/+1555/vault/Projects/Haight/index.md'
  )
  expect(html).toContain(
    'href="/vault/poster?note=%2F%2B1555%2Fprojects%2F1&amp;name=poster.svg&amp;path=people%2F%2B1555%2Fvault%2FProjects%2FHaight%2Fposter.svg"'
  )
  expect(html).toContain('src="blob:one"')
})

it('leaves a poster beside a note unlinked when the note has no path', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Blob(['x'])))
  )
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:one' })
  )
  const { html } = await with_attachments(
    '<img src="poster.svg">',
    '/+1555/projects/1',
    'token'
  )
  expect(html).not.toContain('/vault/poster')
})

it('outlines each subject the pen picked over its poster', () => {
  const poster = `<svg xmlns="http://www.w3.org/2000/svg" itemscope="" itemtype="https://realness.online/posters" itemid="/+1/posters/9"><defs><symbol id="rocks" itemid="/+1/rocks/9"><path fill="#123" d="M0 0"/><path fill="#456" d="M5 5"/></symbol></defs><metadata><g itemprop="subject" itemscope="" itemtype="https://realness.online/subject" itemid="/+1/posters/9/subjects/1"><desc itemprop="name">Guy</desc><desc itemprop="members">rocks:1</desc></g></metadata></svg>`
  const text = outlined(poster)
  const outline = new DOMParser()
    .parseFromString(text, 'image/svg+xml')
    .querySelector('svg > g[stroke]')
  expect(outline?.querySelectorAll('path')).toHaveLength(1)
  expect(outline?.querySelector('path')?.getAttribute('d')).toBe('M5 5')
  expect(outline?.querySelector('path')?.hasAttribute('fill')).toBe(false)
})

it('leaves a poster with no subjects as it is', () => {
  const poster =
    '<svg xmlns="http://www.w3.org/2000/svg" itemid="/+1/posters/9"></svg>'
  expect(outlined(poster)).toBe(poster)
})
