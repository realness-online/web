/** @fileoverview n1: a poster saves to its thought's folder in the vault, and the folder follows the thought's name. */

/** @typedef {import('@/types').Id} Id */
/** @typedef {import('@/types').Thought} Thought */

import { read_items } from '#root/lib/items.js'
import {
  thought_folder_path,
  thought_file_name,
  poster_file_name
} from '@/utils/folder-sync-paths'
import { as_author } from '@/utils/itemid'

/**
 * @typedef {{
 *   token: () => Promise<string | null>
 *   thoughts: (me: Id) => Promise<Thought[]>
 *   html: (itemid: Id) => Promise<string>
 *   upload: (path: string, data: Blob) => Promise<unknown>
 *   directory: (path: string) => Promise<{ items: { fullPath: string, name: string }[] }>
 *   move: (from: string, to: string) => Promise<boolean>
 *   remove?: (path: string) => Promise<unknown>
 *   fetcher?: typeof fetch
 * }} Poster_Vault
 */

/**
 * The thought folder that holds a poster now, as the server finds it by itemid.
 * @param {Id} itemid
 * @param {Poster_Vault} vault
 * @returns {Promise<string | null>} `Thoughts/2027/01-01 Friday evening`
 */
const poster_folder = async (itemid, { token, fetcher = fetch }) => {
  const bearer = await token()
  const response = await fetcher(
    `/v1/vault/poster?${new URLSearchParams({ itemid })}`,
    { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} }
  )
  if (!response.ok) return null
  const [file] = read_items(await response.text(), 'note')
  const path = String(file?.path ?? '')
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null
}

/**
 * Moves every file of an old thought folder into the new one; the note takes
 * the new folder's name.
 * @param {string} root `people/+A/vault`
 * @param {string} from `Thoughts/2027/01-01 Friday evening`
 * @param {string} to
 * @param {Thought} thought
 * @param {Poster_Vault} vault
 */
const move_folder = async (root, from, to, thought, { directory, move }) => {
  const { items } = await directory(`${root}/${from}/`)
  await Promise.all(
    items.map(({ name }) => {
      const target = name.endsWith('.md') ? thought_file_name(thought) : name
      return move(`${root}/${from}/${name}`, `${root}/${to}/${target}`)
    })
  )
}

/**
 * Saves a poster to its thought's folder in the vault. When the thought's name
 * changed, its older folders move to the new name first.
 * @param {Id} itemid
 * @param {Poster_Vault} vault
 * @returns {Promise<string>} the poster's storage path
 */
export const save_poster_to_vault = async (itemid, vault) => {
  const me = /** @type {Id} */ (as_author(itemid))
  const thoughts = await vault.thoughts(me)
  const thought = thoughts.find(each =>
    each.posters.some(poster => poster.id === itemid)
  )
  if (!thought) throw new Error(`${itemid} is in no thought`)
  const root = `people${me}/vault`
  const folder = `Thoughts/${thought_folder_path(thought)}`
  const others = thought.posters.filter(poster => poster.id !== itemid)
  const found = await Promise.all(
    others.map(poster => poster_folder(poster.id, vault))
  )
  const old = [...new Set(found)].filter(
    each => each !== null && each !== folder
  )
  for (const from of old)
    // eslint-disable-next-line no-await-in-loop -- one folder at a time keeps the note's name from racing
    await move_folder(
      root,
      /** @type {string} */ (from),
      folder,
      thought,
      vault
    )
  const path = `${root}/${folder}/${poster_file_name(itemid)}`
  await vault.upload(
    path,
    new Blob([await vault.html(itemid)], { type: 'text/html' })
  )
  return path
}

/**
 * Removes a poster's file from its thought folder in the vault.
 * @param {Id} itemid
 * @param {Poster_Vault} vault
 * @returns {Promise<string | null>} the path removed, or null when the vault had none
 */
export const delete_poster_from_vault = async (itemid, vault) => {
  const folder = await poster_folder(itemid, vault)
  if (!folder || !vault.remove) return null
  const path = `people${as_author(itemid)}/vault/${folder}/${poster_file_name(itemid)}`
  await vault.remove(path)
  return path
}
