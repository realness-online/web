import { mkdir, readFile as read_file, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { item_html, read_items } from '#root/lib/items.js'
import { write_whole } from './whole.js'

const HEAD =
  '<!doctype html>\n<meta charset="utf-8">\n<title>Sync journal</title>\n'

/** j1: the page that keeps pending sync work beside a sync record. */
export const journal_path = record => record.replace(/\.json$/, '.journal.html')

/**
 * @param {string} path
 * @returns {Promise<Map<string, { status: 'pending' | 'done' | 'forgotten', entry: { version: string, at: string, local?: string, inode?: string } | null }> | null>}
 */
export const read_journal = async path => {
  const html = await read_file(path, 'utf8').catch(() => '')
  const rows = read_items(html, 'sync-step')
  if (!rows.length) return null
  /** @type {Map<string, { status: 'pending' | 'done' | 'forgotten', entry: { version: string, at: string, local?: string, inode?: string } | null }>} */
  const found = new Map()
  for (const row of rows) {
    const { status } =
      /** @type {{ status: 'pending' | 'done' | 'forgotten' }} */ (row)
    found.set(row.name, {
      status,
      entry:
        status === 'done'
          ? {
              version: row.version,
              at: row.at,
              ...(row.local && { local: row.local }),
              ...(row.inode && { inode: row.inode })
            }
          : null
    })
  }
  return found
}

/**
 * @param {string} path
 * @param {Map<string, { status: 'pending' | 'done' | 'forgotten', entry: { version: string, at: string, local?: string, inode?: string } | null }> | string[]} rows
 */
export const open_journal = (path, rows) => {
  /** @type {Map<string, { status: 'pending' | 'done' | 'forgotten', entry: { version: string, at: string, local?: string, inode?: string } | null }>} */
  const entries = Array.isArray(rows) ? new Map() : new Map(rows)
  if (Array.isArray(rows))
    for (const name of rows)
      entries.set(name, { status: 'pending', entry: null })
  let chain = Promise.resolve()
  const write = async () => {
    const items = [...entries]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, row]) =>
        item_html('sync-step', {
          name,
          status: row.status,
          version: row.entry?.version ?? '',
          local: row.entry?.local ?? '',
          inode: row.entry?.inode ?? '',
          at: row.entry?.at ?? ''
        })
      )
      .join('')
    await mkdir(dirname(path), { recursive: true })
    await write_whole(path, `${HEAD}${items}`)
  }
  return {
    entries,
    mark(name, entry) {
      entries.set(name, {
        status: entry ? 'done' : 'forgotten',
        entry
      })
      chain = chain.then(write)
      return chain
    },
    flush: () => chain,
    async remove() {
      await chain
      await rm(path, { force: true })
    }
  }
}
