/**
 * m1: which vault file carries each itemid, per person, kept on every write.
 * The map is pages at `people/+A/itemids/`, outside the vault, so folder
 * hashes and sync leave it alone. A piece is named by the itemid's hash, so
 * a lookup reads one small page. Two paths under one itemid both stay listed.
 */
import { createHash as create_hash } from 'node:crypto'
import { carried_itemid } from '#root/lib/carried-itemid.js'
import { hash_index, piece_of } from './hash-index.js'
import { entries_of, page_of } from './index-page.js'

const VAULT = /^people\/(\+[1-9]\d{6,14})\/vault\/.+\.(md|svg|html)$/
const MAP = 'itemids/'
const READ_AT_ONCE = 16

const hashed = itemid => create_hash('sha256').update(itemid).digest('hex')

/** `people/+A/xx.html` from the hash index, moved under `itemids/`. */
const map_key = piece => piece.replace(/^(people\/[^/]+\/)/, `$1${MAP}`)

const itemid_in = file => (file ? carried_itemid(file.body.toString()) : null)

/**
 * @template {{ put: Function, delete: Function, compose: Function, get: Function, walk: Function }} S
 * @param {S} storage
 */
export const itemid_mapped = storage => {
  const index = hash_index({
    async read(piece) {
      const file = await storage.get(map_key(piece))
      return file
        ? {
            entries: entries_of(file.body.toString()),
            generation: file.version
          }
        : { entries: {}, generation: null }
    },
    async write(piece, entries, generation) {
      const guard = generation
        ? { if_version: generation }
        : { if_absent: true }
      await storage.put(map_key(piece), page_of(entries), guard)
    }
  })

  const before = key => (VAULT.test(key) ? storage.get(key) : null)

  /** Move `key` from the itemid it carried to the one it carries now. */
  const moved = async (key, was, now) => {
    if (was === now) return
    if (was) await index.moved(key, hashed(was), null)
    if (now) await index.moved(key, null, hashed(now))
  }

  /** Every path that carries `itemid` in `person`'s vault, sorted. */
  const paths_of = (person, itemid) =>
    index.find(`people/${person}/`, hashed(itemid))

  /**
   * Read every vault file of `person` and write the map anew: the fill, and
   * the daily repair. Returns how many files carry an itemid.
   */
  const rebuild_itemids = async person => {
    const scope = `people/${person}/`
    /** @type {Map<string, Record<string, string[]>>} */
    const pieces = new Map()
    for (const name of Object.keys(await storage.walk(`${scope}${MAP}`)))
      pieces.set(`${scope}${name}`, {})
    const names = Object.keys(await storage.walk(`${scope}vault/`))
      .map(name => `${scope}vault/${name}`)
      .filter(key => VAULT.test(key))
    let found = 0
    for (let start = 0; start < names.length; start += READ_AT_ONCE) {
      const batch = names.slice(start, start + READ_AT_ONCE)
      // eslint-disable-next-line no-await-in-loop -- one batch in memory at a time
      const files = await Promise.all(batch.map(key => storage.get(key)))
      batch.forEach((key, at) => {
        const itemid = itemid_in(files[at])
        if (!itemid) return
        found++
        const version = hashed(itemid)
        const piece = piece_of(scope, version)
        const entries = pieces.get(piece) ?? {}
        entries[version] = [...(entries[version] ?? []), key].sort()
        pieces.set(piece, entries)
      })
    }
    for (const [piece, entries] of pieces)
      // eslint-disable-next-line no-await-in-loop -- one page write at a time
      await storage.put(map_key(piece), page_of(entries))
    return found
  }

  return {
    ...storage,
    rebuild_itemids,
    async put(key, body, options) {
      const old = await before(key)
      const result = await storage.put(key, body, options)
      if (VAULT.test(key))
        await moved(key, itemid_in(old), carried_itemid(String(body)))
      return result
    },
    async delete(key, options) {
      const old = await before(key)
      const result = await storage.delete(key, options)
      if (old) await moved(key, itemid_in(old), null)
      return result
    },
    async compose(key, sources, options) {
      const old = await before(key)
      const result = await storage.compose(key, sources, options)
      if (VAULT.test(key))
        await moved(key, itemid_in(old), itemid_in(await storage.get(key)))
      return result
    },
    paths_of
  }
}
