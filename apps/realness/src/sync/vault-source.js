/**
 * w1: where a vault door reads files. The Mac reads its vault folder; the
 * cloud reads the person's vault in storage. Both list every file with a
 * version, and read one file as text.
 */
import {
  readdir,
  readFile as read_file,
  realpath,
  stat
} from 'node:fs/promises'
import { join, sep } from 'node:path'

/**
 * @typedef {{ version: string, updated: string }} VaultFile
 * @typedef {{ list: (folder?: string) => Promise<Record<string, VaultFile>>, list_markdown?: () => Promise<Record<string, VaultFile>>, read: (path: string) => Promise<string | null>, bytes: (path: string) => Promise<Buffer | null> }} VaultSource
 */

/** Folders that hold no pages a reader opens: the session archive, packages. */
const SKIP = new Set(['Sessions', 'node_modules'])

/**
 * A vault path a source serves: no dot names, no skipped folders.
 * @param {string} path
 */
const is_served = path =>
  !path
    .split('/')
    .some(part => part.startsWith('.') || SKIP.has(part) || part === '')

/**
 * The files under a folder, as vault paths with a version from size and time.
 * @param {string} root
 * @param {string} [folder]
 * @returns {Promise<Record<string, VaultFile>>}
 */
const walk = async (root, folder = '') => {
  const entries = await readdir(join(root, folder), {
    withFileTypes: true
  }).catch(() => [])
  const found = await Promise.all(
    entries.map(async entry => {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (!is_served(path)) return {}
      if (entry.isDirectory()) return walk(root, path)
      if (!entry.isFile()) return {}
      const info = await stat(join(root, path)).catch(() => null)
      if (!info) return {}
      return {
        [path]: {
          version: `${info.size}-${info.mtimeMs}`,
          updated: info.mtime.toISOString()
        }
      }
    })
  )
  return Object.assign({}, ...found)
}

/**
 * The Mac's vault folder. A read never leaves the folder, links included.
 * @param {string} dir
 * @returns {VaultSource}
 */
export const disk_source = dir => {
  /** @param {string} path */
  const bytes = async path => {
    if (!is_served(path)) return null
    try {
      const root = await realpath(dir)
      const full = await realpath(join(root, path))
      if (!full.startsWith(root + sep)) return null
      return await read_file(full)
    } catch {
      return null
    }
  }
  return {
    list: (folder = '') => walk(dir, folder),
    list_markdown: async () =>
      Object.fromEntries(
        Object.entries(await walk(dir)).filter(([path]) => path.endsWith('.md'))
      ),
    bytes,
    async read(path) {
      return (await bytes(path))?.toString('utf8') ?? null
    }
  }
}

/**
 * One person's vault in sync storage, `people/<phone>/vault/`.
 * @param {import('./server.js').SyncStorage} storage
 * @param {string} phone
 * @returns {VaultSource}
 */
export const storage_source = (storage, phone) =>
  folder_source(storage, `people/${phone}/vault/`)

/**
 * One org's notes in sync storage, `orgs/<name>/`.
 * @param {import('./server.js').SyncStorage} storage
 * @param {string} name as in `+realness`
 * @returns {VaultSource}
 */
export const org_source = (storage, name) =>
  folder_source(storage, `orgs/${name}/`)

/**
 * @param {import('./server.js').SyncStorage} storage
 * @param {string} prefix
 * @returns {VaultSource}
 */
const folder_source = (storage, prefix) => {
  /** @param {string} path */
  const bytes = async path => {
    if (!is_served(path)) return null
    const file = await storage.get(`${prefix}${path}`, { fast: true })
    return file ? file.body : null
  }
  return {
    async list(folder = '') {
      const under = folder ? `${folder}/` : ''
      const listed = await storage.walk_meta(`${prefix}${under}`)
      return Object.fromEntries(
        Object.entries(listed).flatMap(([path, file]) => {
          if (!file.version || !is_served(`${under}${path}`)) return []
          return [
            [
              `${under}${path}`,
              { version: file.version, updated: file.updated }
            ]
          ]
        })
      )
    },
    async list_markdown() {
      const listed = await storage.walk_meta(prefix, { glob: '**.md.gz' })
      return Object.fromEntries(
        Object.entries(listed).flatMap(([path, file]) => {
          if (!file.version || !is_served(path)) return []
          return [[path, { version: file.version, updated: file.updated }]]
        })
      )
    },
    bytes,
    async read(path) {
      return (await bytes(path))?.toString('utf8') ?? null
    }
  }
}
