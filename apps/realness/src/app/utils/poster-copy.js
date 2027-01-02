/** @fileoverview n3: a poster's vault file, read through the browser's OPFS copy. The server names the file by itemid once a session; the copy checks it is current on each read. */

/** @typedef {import('@/types').Id} Id */

import { read_item } from '#root/lib/items.js'
import { as_author } from '@/utils/itemid-parse'

/**
 * @typedef {{
 *   copy: { read_key: (key: string) => Promise<string> }
 *   token: () => Promise<string | null | undefined>
 *   fetcher?: typeof fetch
 *   now?: () => number
 * }} Poster_Copy
 */

/**
 * @param {Poster_Copy} options
 * @returns {(itemid: Id) => Promise<string | null>} the poster's vault file, or null when the vault has none
 */
export const poster_copy = ({
  copy,
  token,
  fetcher = fetch,
  now = Date.now
}) => {
  /** @type {Map<string, string>} */
  const keys = new Map()
  /** @type {Map<string, Promise<string | null>>} */
  const asking = new Map()
  /** @type {Map<string, number>} */
  const missed = new Map()
  const miss_ms = 30_000

  /** @param {Id} itemid */
  const key_of = async itemid => {
    const bearer = await token()
    const response = await fetcher(
      `/v1/vault/item?${new URLSearchParams({ itemid })}`,
      { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} }
    )
    if (!response.ok) return null
    const path = String(read_item(await response.text(), 'note')?.path ?? '')
    return path ? `people${as_author(itemid)}/vault/${path}` : null
  }

  /** @param {Id} itemid */
  const read = async itemid => {
    const known = keys.get(itemid)
    if (known)
      try {
        return await copy.read_key(known)
      } catch {
        keys.delete(itemid)
      }
    const missed_at = missed.get(itemid)
    if (missed_at !== undefined && now() - missed_at < miss_ms) return null
    let pending = asking.get(itemid)
    if (!pending) {
      pending = key_of(itemid).finally(() => asking.delete(itemid))
      asking.set(itemid, pending)
    }
    const key = await pending
    if (!key) {
      missed.set(itemid, now())
      return null
    }
    missed.delete(itemid)
    keys.set(itemid, key)
    return copy.read_key(key)
  }

  return read
}
