import { readFile as read_file, rm } from 'node:fs/promises'
import { item_html, read_items } from '#root/lib/items.js'
import { write_whole } from './whole.js'

const HEAD =
  '<!doctype html>\n<meta charset="utf-8">\n<title>Sync tombstones</title>\n'

/** t1: the page that keeps delete records beside a sync record. */
export const tombstone_path = record =>
  record.replace(/\.json$/, '.tombstones.html')

/**
 * @param {string} path
 * @returns {Promise<Map<string, { side: 'mac' | 'cloud', at: number, version: string | null }>>}
 */
export const load_tombstones = async path => {
  const html = await read_file(path, 'utf8').catch(() => '')
  /** @type {Map<string, { side: 'mac' | 'cloud', at: number, version: string | null }>} */
  const found = new Map()
  for (const item of read_items(html, 'sync-tombstone'))
    found.set(item.path, {
      side: item.side === 'mac' ? 'mac' : 'cloud',
      at: Date.parse(item.deleted_at),
      version: item.version || null
    })
  return found
}

/**
 * @param {string} path
 * @param {Map<string, { side: 'mac' | 'cloud', at: number, version: string | null }>} tombstones
 */
export const save_tombstones = async (path, tombstones) => {
  if (!tombstones.size) {
    await rm(path, { force: true })
    return
  }
  const items = [...tombstones]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, tomb]) =>
      item_html('sync-tombstone', {
        path: name,
        side: tomb.side,
        deleted_at: new Date(tomb.at).toISOString(),
        ...(tomb.version && { version: tomb.version })
      })
    )
    .join('')
  await write_whole(path, `${HEAD}${items}`)
}
