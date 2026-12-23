import { item_html } from '#root/lib/items.js'
import {
  frontmatter_data,
  split_frontmatter
} from '#root/src/sync/frontmatter.js'

/** Tags on so many notes that they group nothing. */
const NOISE = new Set(['reference', 'github-stars', 'clippings'])
/** Sites whose notes are mostly starred repos; Topic covers those. */
const SITES_SKIPPED = new Set(['github.com'])
const GROUPS = 6
const NOTES = 5
const MIN_TOPIC = 3
const MIN_QUIET = 5
const YEAR = 31_536_000_000
const PREVIEW_MIN = 12
const PREVIEW_MAX = 160
const PREVIEW_CUT = 157

/**
 * @typedef {{ id: string, title: string, ts: string, file?: string, image?: string, description?: string, host?: string }} FeedNote
 * @typedef {{ name: string, count: number, last: string, notes: FeedNote[] }} FeedGroup
 */

const WEB_URL = /^https?:\/\//
const FENCE_FIELD = /^\s*([a-z_]+)\s*:\s*(.*)$/i
const IMAGE_URL = /\.(?:png|jpe?g|gif|webp|avif|svg)(?:\?|$)/i

/** A page's preview image address, turning a YouTube watch link into its thumbnail. */
const image_url = url => {
  if (!WEB_URL.test(url)) return ''
  const youtube = /^https?:\/\/(?:www\.)?youtube\.com\/watch\?v=([\w-]+)/.exec(
    url
  )
  if (youtube) return `https://i.ytimg.com/vi/${youtube[1]}/hqdefault.jpg`
  return IMAGE_URL.test(url) ? url : ''
}

/** The `key: value` lines of an Obsidian cardlink fence. */
const cardlink_fields = text => {
  const match = /```cardlink\s*\n([\s\S]*?)```/.exec(text)
  if (!match) return {}
  /** @type {Record<string, string>} */
  const fields = {}
  for (const line of match[1].split('\n')) {
    const found = FENCE_FIELD.exec(line)
    if (found)
      fields[found[1].toLowerCase()] = found[2]
        .trim()
        .replace(/^["']|["']$/g, '')
  }
  return fields
}

/** The first line of prose a note holds, as a short preview. */
const prose_line = body => {
  for (const line of body.replace(/```[\s\S]*?```/g, '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^(#{1,6}\s|#\w+$|\||!\[)/.test(trimmed)) continue
    if (/^\d{4}-\d{2}-\d{2}(\s+\d{2}:\d{2}(:\d{2})?)?$/.test(trimmed)) continue
    if (WEB_URL.test(trimmed)) continue
    const cleaned = trimmed
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s*\)?\s*/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
    if (cleaned.length >= PREVIEW_MIN)
      return cleaned.length > PREVIEW_MAX
        ? `${cleaned.slice(0, PREVIEW_CUT)}…`
        : cleaned
  }
  return ''
}

/**
 * A note's preview image, site, and short description for a feed row.
 * @param {string} text the note's whole markdown
 * @returns {{ image: string, description: string, host: string }}
 */
export const note_preview = text => {
  const { front, body } = split_frontmatter(text)
  const data = frontmatter_data(front)
  const card = cardlink_fields(body)
  const title =
    typeof data.title === 'string' ? data.title.trim().toLowerCase() : ''
  const image =
    image_url(card.image ?? '') ||
    image_url(body.match(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/)?.[1] ?? '') ||
    image_url(typeof data.image === 'string' ? data.image : '')
  let description =
    card.description ||
    (typeof data.description === 'string' ? data.description.trim() : '') ||
    prose_line(body)
  if (
    title &&
    (description.toLowerCase() === title ||
      description.toLowerCase().startsWith(`${title} -`))
  )
    description = ''
  const source = typeof data.source === 'string' ? data.source : ''
  let host = card.host ?? ''
  if (!host && WEB_URL.test(source)) host = new URL(source).hostname
  return {
    image,
    description: description.replace(/\s+/g, ' ').trim(),
    host: host.replace(/^www\./, '')
  }
}

/** @param {any[][]} rows group, note id, note title, note date, note file */
const grouped = rows => {
  /** @type {Map<string, Map<string, FeedNote>>} */
  const groups = new Map()
  for (const [group, id, title, ts, file] of rows) {
    const name = String(group ?? '')
    if (!name) continue
    const notes = groups.get(name) ?? new Map()
    notes.set(String(id), {
      id: String(id),
      title: String(title ?? id),
      ts: String(ts ?? ''),
      file: typeof file === 'string' ? file : undefined
    })
    groups.set(name, notes)
  }
  return [...groups].map(([name, notes]) => {
    const sorted = [...notes.values()].sort((a, b) => b.ts.localeCompare(a.ts))
    return {
      name,
      count: sorted.length,
      last: sorted[0]?.ts ?? '',
      notes: sorted.slice(0, NOTES)
    }
  })
}

const biggest = (a, b) => b.count - a.count || a.name.localeCompare(b.name)

/**
 * The three feeds from graph rows: notes by website, by topic, and topics
 * gone quiet for a year.
 * @param {{ sourced: any[][], tagged: any[][], now?: number }} rows
 * @returns {{ source: FeedGroup[], topic: FeedGroup[], quiet: FeedGroup[] }}
 */
export const feeds_from = ({ sourced, tagged, now = Date.now() }) => {
  const sites = grouped(
    sourced.map(([site, ...rest]) => [
      String(site ?? '').replace(/^www\./, ''),
      ...rest
    ])
  ).filter(group => !SITES_SKIPPED.has(group.name) && group.count > 1)
  const topics = grouped(
    tagged.map(([tag, ...rest]) => [String(tag).replace(/^tag:/, ''), ...rest])
  ).filter(group => !NOISE.has(group.name))
  const quiet = topics.filter(
    group =>
      group.count >= MIN_QUIET &&
      group.last &&
      now - Date.parse(group.last) > YEAR
  )
  return {
    source: sites.sort(biggest).slice(0, GROUPS),
    topic: topics
      .filter(group => group.count >= MIN_TOPIC)
      .sort(biggest)
      .slice(0, GROUPS),
    quiet: quiet.sort(biggest).slice(0, GROUPS)
  }
}

/** @param {ReturnType<typeof feeds_from>} feeds */
export const feeds_html = feeds =>
  Object.entries(feeds)
    .flatMap(([feed, groups]) =>
      groups.flatMap(group =>
        group.notes.map(note =>
          item_html('feed-note', {
            feed,
            group: group.name,
            count: String(group.count),
            last: group.last,
            itemid: note.id,
            title: note.title,
            saved: note.ts,
            image: note.image ?? '',
            host: note.host ?? '',
            description: note.description ?? ''
          })
        )
      )
    )
    .join('')

/** Read the preview of each shown note once, and copy it to every group. */
const attach_previews = async (feeds, read_note) => {
  /** @type {Map<string, FeedNote[]>} */
  const by_file = new Map()
  for (const groups of Object.values(feeds))
    for (const group of groups)
      for (const note of group.notes) {
        if (!note.file) continue
        by_file.set(note.file, [...(by_file.get(note.file) ?? []), note])
      }
  await Promise.all(
    [...by_file].map(async ([file, notes]) => {
      const text = await read_note(file).catch(() => '')
      if (!text) return
      const preview = note_preview(text)
      for (const note of notes) Object.assign(note, preview)
    })
  )
}

/**
 * @param {{ graphs: { query: (owner_key: string, cypher: string) => Promise<{ rows: any[][] }> }, owner: string, read_note: (file: string) => Promise<string> }} options
 */
export const person_feeds = async ({ graphs, owner, read_note }) => {
  const key = `people/${owner}`
  const [sourced, tagged] = await Promise.all([
    graphs.query(
      key,
      'MATCH (n:N)-[:SOURCED]->(s:N) RETURN s.label, n.id, n.label, n.ts, n.file'
    ),
    graphs.query(
      key,
      'MATCH (n:N)-[:TAGGED]->(t:N) RETURN t.id, n.id, n.label, n.ts, n.file'
    )
  ])
  const feeds = feeds_from({ sourced: sourced.rows, tagged: tagged.rows })
  await attach_previews(feeds, read_note)
  return feeds_html(feeds)
}
