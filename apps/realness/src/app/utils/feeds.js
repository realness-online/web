import { settled_token } from '@/utils/settled-user'
import { read_items } from '#root/lib/items.js'

/** @type {Promise<Record<string, { name: string, count: number, last: string, notes: { itemid: string, title: string, saved: string, image: string, host: string, description: string }[] }[]>> | null} */
let loading = null

/**
 * @param {Record<string, string>[]} rows
 */
const feeds_of = rows => {
  /** @type {Record<string, Map<string, { name: string, count: number, last: string, notes: { itemid: string, title: string, saved: string, image: string, host: string, description: string }[] }>>} */
  const feeds = {}
  for (const row of rows) {
    const groups = (feeds[row.feed] ??= new Map())
    const group = groups.get(row.group) ?? {
      name: row.group,
      count: Number(row.count),
      last: row.last ?? '',
      notes: []
    }
    group.notes.push({
      itemid: row.itemid,
      title: row.title,
      saved: row.saved ?? '',
      image: row.image ?? '',
      host: row.host ?? '',
      description: row.description ?? ''
    })
    groups.set(row.group, group)
  }
  return Object.fromEntries(
    Object.entries(feeds).map(([feed, groups]) => [feed, [...groups.values()]])
  )
}

/** The Dashboard's feeds, fetched once for every feed card. */
export const load_feeds = () => {
  loading ??= (async () => {
    const token = await settled_token()
    const response = await fetch('/v1/vault/feeds', {
      cache: 'no-store',
      headers: token ? { authorization: `Bearer ${token}` } : {}
    })
    if (!response.ok) return {}
    return feeds_of(read_items(await response.text(), 'feed-note'))
  })().finally(() => setTimeout(() => (loading = null)))
  return loading
}
