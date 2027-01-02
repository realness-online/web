/* eslint-disable no-await-in-loop -- folders open one level at a time */
/**
 * v1: the browser's own copy of the vault files it has read, in OPFS, with the
 * OPFS root as the vault root. Sync keeps each person's vault under
 * `people/<id>/vault/`. A file comes in on first read; `versions.html`
 * names each held file's version. A held file answers first; a HEAD asks sync
 * for its hash, and the file comes in only when the hashes differ.
 */
import { item_html, read_items } from '#root/lib/items.js'

const VERSIONS = 'versions.html'
const CONFLICT = 412
const NOT_FOUND = 404
const TYPE = 'held'

const version_of = response =>
  response.headers.get('etag')?.replace(/"/g, '') ?? ''

/**
 * @param {{ base: string, token: () => Promise<string | null | undefined>, root: () => Promise<FileSystemDirectoryHandle>, owner?: () => string | null | undefined }} options
 */
export const vault_copy = ({ base, token, root, owner = () => '' }) => {
  const owner_id = () => String(owner() ?? '').replace(/^\//, '')
  const address = place =>
    `${base.replace(/\/$/, '')}/${place.split('/').map(encodeURIComponent).join('/')}`
  const source = place =>
    owner_id() && !place.startsWith('people/')
      ? `people/${owner_id()}/vault/${place}`
      : place
  /** A storage key as a place: the owner's own vault sits at the root, any other person's under `people/`. */
  const place_of = key => {
    const own = `people/${owner_id()}/vault/`
    return owner_id() && key.startsWith(own) ? key.slice(own.length) : key
  }

  const call = async (method, place, headers = {}, body = undefined) => {
    const bearer = await token()
    return fetch(address(source(place)), {
      method,
      headers: {
        ...headers,
        ...(bearer && { authorization: `Bearer ${bearer}` })
      },
      ...(body === undefined ? {} : { body })
    })
  }

  const folder = async (parts, create) => {
    let dir = await root()
    for (const part of parts)
      dir = await dir.getDirectoryHandle(part, { create })
    return dir
  }

  const save = async (place, text) => {
    const parts = place.split('/')
    const dir = await folder(parts.slice(0, -1), true)
    const file = await dir.getFileHandle(parts.at(-1), { create: true })
    const writer = await file.createWritable()
    await writer.write(text)
    await writer.close()
  }

  const load = async place => {
    const parts = place.split('/')
    try {
      const dir = await folder(parts.slice(0, -1), false)
      const file = await dir.getFileHandle(parts.at(-1))
      return await (await file.getFile()).text()
    } catch (error) {
      if (error.name === 'NotFoundError') return null
      throw error
    }
  }

  /** @returns {Promise<Map<string, string>>} */
  const versions = async () =>
    new Map(
      read_items((await load(VERSIONS)) ?? '', TYPE).map(row => [
        String(row.path),
        String(row.version)
      ])
    )

  const save_versions = held =>
    save(
      VERSIONS,
      [...held]
        .map(([path, kept]) => item_html(TYPE, { path, version: kept }))
        .join('')
    )

  const keep_version = async (place, version) => {
    const held = await versions()
    held.set(place, version)
    await save_versions(held)
  }

  const forget = async place => {
    const parts = place.split('/')
    try {
      const dir = await folder(parts.slice(0, -1), false)
      await dir.removeEntry(parts.at(-1))
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error
    }
    const held = await versions()
    held.delete(place)
    await save_versions(held)
  }

  /** Sync's hash for the file, or 'offline' when the network cannot answer. */
  const sync_version = place =>
    call('HEAD', place).then(
      response => (response.ok ? version_of(response) : null),
      () => 'offline'
    )

  /** The file's text: the held copy while sync's hash matches, else sync's. */
  const read = async place => {
    const held_text = await load(place)
    const known = (await versions()).get(place)
    if (held_text !== null && known !== undefined) {
      const sync = await sync_version(place)
      if (sync === known || sync === 'offline') return held_text
    }
    let response
    try {
      response = await call('GET', place)
    } catch (error) {
      const held = await load(place)
      if (held === null) throw error
      return held
    }
    if (response.status === NOT_FOUND) await forget(place)
    if (!response.ok) throw new Error(`vault read ${place}: ${response.status}`)
    const text = await response.text()
    await save(place, text)
    await keep_version(place, version_of(response))
    return text
  }

  /**
   * Keep the text here, then on sync against the version held. A clash keeps
   * both: sync's file stays, this text lands beside it as `.browser`.
   */
  const write = async (place, text) => {
    await save(place, text)
    const held = (await versions()).get(place)
    const response = await call(
      'PUT',
      place,
      held ? { 'if-match': `"${held}"` } : { 'if-none-match': '*' },
      text
    )
    if (response.status === CONFLICT) {
      const beside = place.replace(/(\.[^./]+)?$/, '.browser$1')
      await write(beside, text)
      await read(place)
      return { place: beside, clash: true }
    }
    if (!response.ok)
      throw new Error(`vault write ${place}: ${response.status}`)
    await keep_version(place, version_of(response))
    return { place, clash: false }
  }

  /** Sync said this file changed; a held file reads again. */
  const changed = async place => {
    if (!(await versions()).has(place)) return
    try {
      await read(place)
    } catch (error) {
      if ((await versions()).has(place)) throw error
    }
  }

  return {
    read,
    write,
    changed,
    held: versions,
    read_key: key => read(place_of(key)),
    forget_key: key => forget(place_of(key))
  }
}
