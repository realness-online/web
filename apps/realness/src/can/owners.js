import { existsSync as exists_sync } from 'node:fs'
import { HTTP } from '#root/lib/http.js'
import { join } from 'node:path'
import { disk } from './disk.js'
import { routed } from './routed.js'

const SUFFIX = '.gz'
const shown = name =>
  name.endsWith(SUFFIX) ? name.slice(0, -SUFFIX.length) : name
const plain_entries = entries =>
  Object.fromEntries(
    Object.entries(entries).map(([name, value]) => [shown(name), value])
  )

/**
 * A folder on the Mac as a store: keys are plain names, and a file kept as
 * `name.gz`, as sessions are, reads under `name`.
 * @param {string} dir
 */
const mac_folder = dir => {
  const files = disk(dir)
  const at = key =>
    exists_sync(join(dir, key)) || !exists_sync(join(dir, `${key}${SUFFIX}`))
      ? key
      : `${key}${SUFFIX}`
  return {
    ...files,
    get: (key, options) => files.get(at(key), options),
    stat: key => files.stat(at(key)),
    put: (key, body, options) => files.put(at(key), body, options),
    delete: (key, options) => files.delete(at(key), options),
    async list(prefix) {
      const listing = await files.list(prefix)
      return { ...listing, files: listing.files.map(shown) }
    },
    walk: async prefix => plain_entries(await files.walk(prefix)),
    walk_meta: async (prefix, ...args) =>
      plain_entries(await files.walk_meta(prefix, ...args)),
    find: async (scope, version) =>
      (await files.find(scope, version)).map(shown)
  }
}

/** w2: member lists and hash pages stay with production at any depth. */
const SERVER_FILE = /(^|\/)(members|sync-hash)\.html$/

/** A view of `store` below `prefix`, with keys relative to it. */
const under = (store, prefix) => ({
  get: (key, options) => store.get(prefix + key, options),
  put: (key, body, options) => store.put(prefix + key, body, options),
  delete: (key, options) => store.delete(prefix + key, options),
  stat: key => store.stat(prefix + key),
  list: at => store.list(prefix + at),
  walk: at => store.walk(prefix + at),
  walk_meta: (at, ...args) => store.walk_meta(prefix + at, ...args),
  find: async (scope, version) =>
    (await store.find(prefix + scope, version)).map(key =>
      key.slice(prefix.length)
    )
})

const server_only = entries =>
  Object.fromEntries(
    Object.entries(entries).filter(([key]) => SERVER_FILE.test(key))
  )

/**
 * w2: org files from the Mac, with each org's member lists and hash pages,
 * and the orgs the Mac lacks, from the copy.
 * @param {any} mac
 * @param {any} copy
 */
const org_layer = (mac, copy) => {
  const to = key => (SERVER_FILE.test(key) ? copy : mac)
  const both = method => async at => ({
    ...(await mac[method](at)),
    ...server_only(await copy[method](at))
  })
  return {
    ...mac,
    get: (key, options) => to(key).get(key, options),
    put: (key, body, options) => to(key).put(key, body, options),
    delete: (key, options) => to(key).delete(key, options),
    stat: key => to(key).stat(key),
    async list(at) {
      const [own, kept] = await Promise.all([mac.list(at), copy.list(at)])
      return {
        ...own,
        files: [
          ...new Set([
            ...own.files,
            ...kept.files.filter(name => SERVER_FILE.test(name))
          ])
        ],
        folders: [...new Set([...own.folders, ...kept.folders])]
      }
    },
    walk: both('walk'),
    walk_meta: async (at, ...args) => ({
      ...(await mac.walk_meta(at, ...args)),
      ...server_only(await copy.walk_meta(at, ...args))
    }),
    find: async (scope, version) => [
      ...new Set([
        ...(await mac.find(scope, version)),
        ...(await copy.find(scope, version)).filter(key =>
          SERVER_FILE.test(key)
        )
      ])
    ]
  }
}

/** w3: a write the Mac does not own, refused with a warning. */
class ProductionOwned extends Error {
  status = HTTP.FORBIDDEN
  constructor(key) {
    super(`${key} belongs to production; change it on realness.online`)
    this.warning = this.message
  }
}

/**
 * w3: on the Mac, people's and orgs' files are written only where the Mac
 * owns them. The server's own records stay writable as local scratch.
 * @param {any} storage
 * @param {(key: string) => boolean} owned
 */
const refusing = (storage, owned) => {
  const check = key => {
    if (/^(people|orgs)\//.test(key) && !owned(key))
      throw new ProductionOwned(key)
  }
  return {
    ...storage,
    put: async (key, body, options) => {
      check(key)
      return await storage.put(key, body, options)
    },
    delete: async (key, options) => {
      check(key)
      return await storage.delete(key, options)
    },
    compose: async (key, sources, options) => {
      check(key)
      return await storage.compose(key, sources, options)
    }
  }
}

/**
 * w1: on the Mac, the folders a person writes are read from the Mac itself:
 * their vault, their quarantine, and the org folders; w2: member lists and hash pages stay in the copy. Every other key stays in
 * `storage`, the copy of production.
 * @param {{ storage: any, owner: string, vault?: string | null, quarantine?: string | null, orgs?: string | null }} where
 */
export const mac_owned = ({ storage, owner, vault, quarantine, orgs }) => {
  const mine = [
    vault && `people/${owner}/vault/`,
    quarantine && `people/${owner}/quarantine/`
  ].filter(Boolean)
  const graph = [`people/${owner}/graph.rl`, `people/${owner}/graph-log.html`]
  const owned = key =>
    mine.some(prefix => key.startsWith(prefix)) ||
    graph.includes(key) ||
    Boolean(orgs && key.startsWith('orgs/') && !SERVER_FILE.test(key))
  return refusing(
    /** @type {[string, string | null | undefined][]} */ ([
      [`people/${owner}/vault/`, vault],
      [`people/${owner}/quarantine/`, quarantine]
    ]).reduce(
      (store, [prefix, dir]) =>
        dir ? routed(store, prefix, mac_folder(dir)) : store,
      orgs
        ? routed(
            storage,
            'orgs/',
            org_layer(mac_folder(orgs), under(storage, 'orgs/'))
          )
        : storage
    ),
    owned
  )
}
