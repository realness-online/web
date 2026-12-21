/**
 * File one saved clipping by hand: read the waiting clippings in a vault,
 * suggest folders from the Jev sort report, and move a chosen note into
 * `Resources/<folder>/` with its tags and kind written.
 */
import { gunzipSync as gunzip_sync } from 'node:zlib'
import { basename, dirname } from 'node:path'
import { HTTP } from '#root/lib/http.js'

const GZIP_MAGIC = Buffer.from('1f8b', 'hex')
const EXCERPT_CHARS = 240
const text_of = body =>
  (body.subarray(0, 2).equals(GZIP_MAGIC) ? gunzip_sync(body) : body).toString(
    'utf8'
  )

const escape = text =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** Split frontmatter lines from the note body. */
export const split_note = text => {
  const lines = text.split('\n')
  if (lines[0] !== '---') return { front: [], body: text }
  const end = lines.indexOf('---', 1)
  if (end === -1) return { front: [], body: text }
  return { front: lines.slice(1, end), body: lines.slice(end + 1).join('\n') }
}

/** One frontmatter value, unquoted. */
export const front_value = (front, key) => {
  const line = front.find(item => item.startsWith(`${key}:`))
  if (!line) return ''
  return line
    .slice(key.length + 1)
    .trim()
    .replace(/^"|"$/g, '')
}

const tags_of = front => {
  const at = front.findIndex(line => line.startsWith('tags:'))
  if (at === -1) return []
  const inline = front[at].slice(5).trim()
  if (inline.startsWith('['))
    return inline
      .slice(1, -1)
      .split(',')
      .map(item => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  const tags = []
  for (let i = at + 1; i < front.length && /^\s+-\s*/.test(front[i]); i++)
    tags.push(front[i].replace(/^\s+-\s*/, '').replace(/^["']|["']$/g, ''))
  return tags
}

/** Write `clippings`, the area tag, and the kind into the frontmatter. */
export const with_filing = (text, kind, tag) => {
  const { front, body } = split_note(text)
  const tags = [...new Set(['clippings', tag, ...tags_of(front)])]
  const tags_at = front.findIndex(line => line.startsWith('tags:'))
  const without_tags = front.filter((line, at) => {
    if (tags_at === -1) return true
    if (at === tags_at) return false
    return !(at > tags_at && /^\s+-\s*/.test(line))
  })
  const without_kind = without_tags.filter(line => !line.startsWith('kind:'))
  without_kind.push(
    'tags:',
    ...tags.map(name => `  - "${name}"`),
    `kind: ${kind}`
  )
  return `---\n${without_kind.join('\n')}\n---\n${body}`
}

/** Map a clipping's vault path to Jev's waiting suggestion. */
export const parse_sort_page = html => {
  const suggestions = new Map()
  for (const block of html.match(/<article[\s\S]*?<\/article>/g) ?? []) {
    const file = block.match(/itemprop="file">([^<]+)/)?.[1] ?? ''
    const status = block.match(/itemprop="status">([^<]+)/)?.[1] ?? ''
    if (!file || status !== 'ask') continue
    suggestions.set(file, {
      folder: block.match(/itemprop="folder">([^<]+)/)?.[1] ?? '',
      confidence: Number(
        block.match(/itemprop="confidence">([^<]+)/)?.[1] ?? 0
      ),
      kind: block.match(/itemprop="kind">([^<]+)/)?.[1] ?? ''
    })
  }
  return suggestions
}

/** Short plain text for the review card. */
export const clip_excerpt = text => {
  const { body } = split_note(text)
  return body
    .replace(/```cardlink[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EXCERPT_CHARS)
}

const SAMPLES = 3
const TOPS = ['Resources', 'Areas']

/** Resource folders with notes, and each top Area folder, each with a few note titles that live there. */
export const folder_samples = async (storage, owner) => {
  const folders = new Map()
  const walks = await Promise.all(
    TOPS.map(top => storage.walk(`people/${owner}/vault/${top}/`))
  )
  for (const [at, top] of TOPS.entries()) {
    const files = walks[at]
    for (const key of Object.keys(files).sort()) {
      if (!key.endsWith('.md')) continue
      const folder = dirname(key)
      if (!folder || folder === '.') continue
      if (folder.split('/').some(part => part.startsWith('.'))) continue
      const name =
        top === 'Areas' ? `Areas/${folder.split('/')[0]}` : `${top}/${folder}`
      if (!folders.has(name)) folders.set(name, [])
      const title = basename(key, '.md')
      const samples = folders.get(name)
      if (!title.startsWith(':') && samples.length < SAMPLES)
        samples.push(title)
    }
  }
  return new Map([...folders].sort(([a], [b]) => a.localeCompare(b)))
}

/** Resource folders with notes in them, and the top folders of Areas. */
export const resource_folders = async (storage, owner) => [
  ...(await folder_samples(storage, owner)).keys()
]

/** One field from a cardlink block. */
const card_value = (text, key) =>
  text
    .match(/```cardlink([\s\S]*?)```/)?.[1]
    ?.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))?.[1]
    ?.trim()
    .replace(/^"|"$/g, '') ?? ''

const vault_key = (owner, path) => `people/${owner}/vault/${path}`

/** Waiting clippings, best suggestion first, with the folders a person can pick. */
export const waiting_clippings = async (storage, owner) => {
  const page = await storage
    .get(vault_key(owner, 'Projects/graph-memory/clippings-sort.html'))
    .catch(() => null)
  const suggestions = page ? parse_sort_page(text_of(page.body)) : new Map()
  const listed = await storage.list(`people/${owner}/vault/Clippings/`)
  const files = listed.files
    .filter(name => name.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b))
  const samples = await folder_samples(storage, owner)
  const folders = [...samples.keys()]
  const clippings = (
    await Promise.all(
      files.map(async name => {
        const path = `Clippings/${name}`
        const found = await storage.get(vault_key(owner, path))
        if (!found) return null
        const text = text_of(found.body)
        const { front } = split_note(text)
        const suggestion = suggestions.get(path) ?? {}
        const folder = folders.includes(suggestion.folder)
          ? suggestion.folder
          : ''
        return {
          itemid: front_value(front, 'itemid'),
          title:
            front_value(front, 'title') ||
            text.match(/^# (.+)$/m)?.[1]?.trim() ||
            basename(name, '.md'),
          source: front_value(front, 'source'),
          excerpt: clip_excerpt(text),
          description:
            front_value(front, 'description') ||
            card_value(text, 'description'),
          image: card_value(text, 'image').startsWith('https://')
            ? card_value(text, 'image')
            : '',
          published: front_value(front, 'published'),
          file: path,
          folder,
          confidence: suggestion.confidence ?? 0,
          kind: suggestion.kind || front_value(front, 'kind') || 'article'
        }
      })
    )
  ).filter(Boolean)
  clippings.sort(
    (a, b) => b.confidence - a.confidence || a.title.localeCompare(b.title)
  )
  return { clippings, folders, samples }
}

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status })
}

/** Move one clipping into a resource folder, keeping its itemid and body. */
export const file_clipping = async ({
  storage,
  owner,
  path,
  folder,
  kind = ''
}) => {
  if (typeof path !== 'string' || !/^Clippings\/[^/]+\.md$/.test(path))
    fail(HTTP.BAD_REQUEST, 'Choose a clipping in Clippings/')
  if (
    typeof folder !== 'string' ||
    !/^(?:Resources\/[^/]+(?:\/[^/]+)*|Areas\/[^/]+)$/.test(folder) ||
    folder.split('/').includes('..')
  )
    fail(HTTP.BAD_REQUEST, 'Choose a folder under Resources/ or Areas/')
  const folders = await resource_folders(storage, owner)
  if (!folders.includes(folder))
    fail(HTTP.BAD_REQUEST, 'That folder is not in Resources/ or Areas/')
  const source_key = vault_key(owner, path)
  const found = await storage.get(source_key)
  if (!found) fail(HTTP.NOT_FOUND, 'That clipping is not there any more')
  const text = text_of(found.body)
  const { front } = split_note(text)
  const chosen_kind = kind || front_value(front, 'kind') || 'article'
  if (!/^[a-z]+$/.test(chosen_kind))
    fail(HTTP.BAD_REQUEST, 'Unknown clipping kind')
  const [, tag] = folder.split('/')
  const name = basename(path)
  const free_target = async (n = 1) => {
    const file = n === 1 ? name : `${basename(name, '.md')} ${n}.md`
    const target = area_target(folder, file)
    return (await storage.get(vault_key(owner, target)))
      ? free_target(n + 1)
      : target
  }
  const target = await free_target()
  await storage.put(
    vault_key(owner, target),
    with_filing(text, chosen_kind, tag)
  )
  await storage.delete(source_key)
  return { path: target, folder, kind: chosen_kind }
}

/** Move one filed clipping back to Clippings/ and drop the filed tag and kind. */
export const unfile_clipping = async ({ storage, owner, path }) => {
  if (
    typeof path !== 'string' ||
    !/^(?:Resources|Areas)\/[^/]+(?:\/[^/]+)*\/[^/]+\.md$/.test(path) ||
    path.split('/').includes('..')
  )
    fail(HTTP.BAD_REQUEST, 'Choose a filed clipping in Resources/ or Areas/')
  const source_key = vault_key(owner, path)
  const found = await storage.get(source_key)
  if (!found) fail(HTTP.NOT_FOUND, 'That clipping is not there any more')
  const text = text_of(found.body)
  const { front, body } = split_note(text)
  const [, area] = path.split('/')
  const tags = tags_of(front).filter(tag => tag !== area)
  const rest = front.filter(
    line =>
      !line.startsWith('kind:') &&
      !line.startsWith('tags:') &&
      !/^\s+-\s*/.test(line)
  )
  const restored = tags.length
    ? [...rest, 'tags:', ...tags.map(name => `  - "${name}"`)]
    : rest
  const target = `Clippings/${basename(path)}`
  await storage.put(
    vault_key(owner, target),
    `---\n${restored.join('\n')}\n---\n${body}`
  )
  await storage.delete(source_key)
  return { path: target }
}

const area_target = (folder, name) => `${folder}/${name}`

/** The microdata list of waiting clippings and folders for the work panel. */
export const clippings_html = ({ clippings, folders, samples = new Map() }) =>
  `<section id="clippings-work">
<p data-count="${clippings.length}">${clippings.length} clipping${clippings.length === 1 ? '' : 's'} need${clippings.length === 1 ? 's' : ''} a folder</p>
<ul data-folders>${folders.map(folder => `<li>${escape(folder)}${(samples.get(folder) ?? []).map(title => `<small data-sample>${escape(title)}</small>`).join('')}</li>`).join('')}</ul>
${clippings
  .map(
    clipping =>
      `<article itemscope itemtype="/Clipping"${clipping.itemid ? ` itemid="${escape(clipping.itemid)}"` : ''}><dl><dt>title</dt><dd><span itemprop="name">${escape(clipping.title)}</span></dd><dt>source</dt><dd><span itemprop="url">${escape(clipping.source)}</span></dd><dt>excerpt</dt><dd><span itemprop="text">${escape(clipping.excerpt)}</span></dd><dt>description</dt><dd><span itemprop="description">${escape(clipping.description)}</span></dd><dt>image</dt><dd><span itemprop="image">${escape(clipping.image)}</span></dd><dt>published</dt><dd><span itemprop="datePublished">${escape(clipping.published)}</span></dd><dt>file</dt><dd><span itemprop="file">${escape(clipping.file)}</span></dd><dt>folder</dt><dd><span itemprop="folder">${escape(clipping.folder)}</span></dd><dt>confidence</dt><dd><span itemprop="confidence">${escape(clipping.confidence)}</span></dd><dt>kind</dt><dd><span itemprop="kind">${escape(clipping.kind)}</span></dd></dl></article>`
  )
  .join('\n')}
</section>`
