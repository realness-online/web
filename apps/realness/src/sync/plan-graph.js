/**
 * r8: a Relate graph of people, orgs, folders, and plans. One query lists the
 * plans a person can open; writes rebuild the graph in the background.
 */
import {
  spawn as spawn_child,
  spawnSync as spawn_sync
} from 'node:child_process'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdtemp,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { can } from '#root/src/can/can.js'
import { read_members } from '#root/src/can/members.js'
import { PLAN_PATH, plan_summary } from '#root/src/sync/vault-plans.js'
import { network_people } from '#root/src/sync/admins.js'
import { text_of } from '#root/src/sync/orgs.js'
import { item_html, read_item } from '#root/lib/items.js'

/** @param {number} ms */
const pause = ms =>
  new Promise(done => {
    setTimeout(done, ms)
  })

export const PLAN_GRAPH_KEY = 'plan-graph.rl'
export const PLAN_GRAPH_REV = 'plan-graph-rev'

const HELPER = join(
  dirname(file_url_to_path(import.meta.url)),
  '../../server/sync/graph-helper/target/release/sync-graph-helper'
)

const OWN_FOLDERS = ['Projects', 'Archive/Projects']
const ORG_FOLDERS = ['Projects/', 'Archive/Projects/']
const PHONE = /^\+[1-9]\d{6,14}$/
const QUERY_TIMEOUT_MS = 1500
const BUILD_TIMEOUT_MS = 5000
const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 30_000
/** Rounds `ensure` takes to catch up with writes that land while it builds. */
const ENSURE_TRIES = 4
/** Tries a query gets before its error reaches the caller. */
const QUERY_TRIES = 4
/** A query's wait before its next try, times the try number. */
const QUERY_RETRY_MS = 25
/** How long a burst of writes settles before a background rebuild. */
const SETTLE_MS = 40

const folder_of = key => key.slice(0, key.lastIndexOf('/'))

/** A plan path that belongs in the graph. */
export const affects_graph = path =>
  path.endsWith('/members.html') ||
  path.endsWith('/rights.html') ||
  /^orgs\/[^/]+\/(?:Archive\/)?Projects\//.test(path) ||
  /^people\/[^/]+\/vault\/(?:Archive\/)?Projects\//.test(path)

/** @type {WeakMap<object, Set<{ touch: (path: string) => void | Promise<void>, matches: (path: string) => boolean }>>} */
const watchers = new WeakMap()
const wrapped = new WeakSet()

/**
 * Read the graph revision page; empty when none is written yet.
 * @param {import('./server.js').SyncStorage} storage
 */
export const read_revision = async storage => {
  const page = await storage.get(PLAN_GRAPH_REV)
  return page
    ? String(read_item(page.body.toString('utf8'), 'graph-rev')?.at ?? '')
    : ''
}

/** Google Cloud Storage takes one write per second to one object. */
export const REV_GAP_MS = 1000

/** @type {WeakMap<object, { last: number, pending: boolean, writing: Promise<void> }>} */
const bumps = new WeakMap()
const REVISION_WAIT_MS = 2000

/**
 * Ask for a new revision after a write the graph reads. Bursts share one
 * revision write, at most one per `REV_GAP_MS`; a refused write retries with
 * backoff until it lands.
 * @param {import('./server.js').SyncStorage} storage
 * @param {(message: string) => void} [log]
 */
export const bump_revision = (
  storage,
  log = message => process.stderr.write(`${message}\n`)
) => {
  const state = bumps.get(storage) ?? {
    last: 0,
    pending: false,
    writing: Promise.resolve()
  }
  bumps.set(storage, state)
  state.pending = true
  state.writing = state.writing.then(async () => {
    if (!state.pending) return
    const wait = state.last + REV_GAP_MS - Date.now()
    if (wait > 0) await pause(wait)
    state.pending = false
    const put = async attempt => {
      try {
        await storage.put(
          PLAN_GRAPH_REV,
          item_html('graph-rev', { at: random_uuid() })
        )
        state.last = Date.now()
      } catch (error) {
        log(`plan graph revision: ${error.message}`)
        await pause(
          Math.min(REV_GAP_MS * 2 ** Math.min(attempt, 5), RETRY_MAX_MS)
        )
        await put(attempt + 1)
      }
    }
    await put(0)
  })
  return state.writing
}

/**
 * Wait for the revision writes asked for so far.
 * @param {import('./server.js').SyncStorage} storage
 * @param {number} [ms]
 */
export const revision_written = async (storage, ms = REVISION_WAIT_MS) => {
  const writing = bumps.get(storage)?.writing
  if (!writing) return
  await /** @type {Promise<void>} */ (
    new Promise(resolve => {
      const timer = setTimeout(resolve, ms)
      timer.unref?.()
      writing
        .catch(() => {})
        .finally(() => {
          clearTimeout(timer)
          resolve()
        })
    })
  )
}

/**
 * Wrap a storage object once so every write under the graph reaches its
 * listeners, including tests and the Mac's direct store writes.
 * @param {import('./server.js').SyncStorage} storage
 * @param {(path: string) => void | Promise<void>} touch
 * @param {(line: string) => void} log
 * @param {(path: string) => boolean} [matches]
 */
const watch_storage = (storage, touch, log, matches = affects_graph) => {
  let listeners = watchers.get(storage)
  if (!listeners) {
    listeners = new Set()
    watchers.set(storage, listeners)
  }
  const entry = { touch, matches }
  listeners.add(entry)
  const unwatch = () => {
    listeners.delete(entry)
  }
  if (wrapped.has(storage)) return unwatch
  wrapped.add(storage)
  const original_put = storage.put.bind(storage)
  const original_delete = storage.delete.bind(storage)
  const original_compose = storage.compose?.bind(storage)
  const notify = async path => {
    const current = watchers.get(storage)
    const matched = current
      ? [...current].filter(listener => listener.matches(path))
      : []
    if (!matched.length) return
    const plan_changed = matched.some(
      listener => listener.matches === affects_graph
    )
    if (plan_changed) bump_revision(storage, log)
    await Promise.all(matched.map(listener => listener.touch(path)))
    if (
      plan_changed &&
      (path.endsWith('/members.html') || path.endsWith('/rights.html'))
    )
      await revision_written(storage)
  }
  storage.put = async (key, body, options) => {
    const version = await original_put(key, body, options)
    if (key !== PLAN_GRAPH_KEY && key !== PLAN_GRAPH_REV) await notify(key)
    return version
  }
  storage.delete = async (key, options) => {
    const result = await original_delete(key, options)
    if (key !== PLAN_GRAPH_KEY && key !== PLAN_GRAPH_REV) await notify(key)
    return result
  }
  if (original_compose)
    storage.compose = async (key, sources, options) => {
      const result = await original_compose(key, sources, options)
      if (key !== PLAN_GRAPH_KEY && key !== PLAN_GRAPH_REV) await notify(key)
      return result
    }
  return unwatch
}

/**
 * The members of each folder in an org that has its own members page.
 * @param {import('./server.js').SyncStorage} storage
 * @param {{ folder: string, listed: Record<string, unknown> }[]} listings
 * @param {(message: string) => void} log
 * @returns {Promise<Map<string, string[]>>}
 */
const read_member_pages = async (storage, listings, log) => {
  const keys = listings.flatMap(({ folder, listed }) =>
    Object.keys(listed)
      .filter(file => file.endsWith('members.html'))
      .map(file => `${folder}${file}`)
  )
  const lists = await Promise.all(
    keys.map(async key => {
      try {
        const page = await storage.get(key)
        return page ? read_members(text_of(page.body)).members : null
      } catch (error) {
        log(`plan graph: skip members ${key}: ${error.message}`)
        return []
      }
    })
  )
  const pages = new Map()
  keys.forEach((key, at) => {
    if (lists[at]) pages.set(folder_of(key), lists[at])
  })
  return pages
}

/**
 * Whether a folder plan has a scout beside its index.
 * @param {Record<string, unknown>} listed
 * @param {string} name
 */
const has_scout = (listed, name) =>
  name.endsWith('/index.md') &&
  Boolean(listed[name.replace(/index\.md$/, 'scout.html')])

/**
 * Every node and edge the plan list reads, built from pages alone.
 * @param {import('./server.js').SyncStorage} storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @param {(line: string) => void} [log]
 */
const build_plan_graph = async (storage, rights, log = () => {}) => {
  const nodes = new Map()
  const edges = new Map()
  const add_node = (label, id, props = {}) => {
    const key = `${label}:${id}`
    if (!nodes.has(key)) nodes.set(key, { label, id, ...props })
  }
  const add_edge = (kind, from, to) => {
    edges.set(`${kind}:${from}->${to}`, { kind, from, to })
  }
  const grants_of = new Map()
  const grants_for = async owner => {
    if (!grants_of.has(owner))
      grants_of.set(owner, (await rights.grants(owner)).grants)
    return grants_of.get(owner)
  }
  const grants_or_empty = async owner => {
    try {
      return await grants_for(owner)
    } catch (error) {
      log(`plan graph: skip rights for ${owner}: ${error.message}`)
      return []
    }
  }
  add_node('Commons', 'commons')
  let network = new Set()
  try {
    network = new Set(
      (await network_people(storage)).map(person => person.phone)
    )
  } catch (error) {
    log(`plan graph: skip commons network: ${error.message}`)
  }
  const add_plan = (itemid, key, summary) => {
    add_node('Plan', itemid, {
      path: key,
      summary: JSON.stringify({ ...summary, path: key })
    })
  }

  const { folders: person_folders = [] } = await storage.list('people/')
  const people = person_folders
    .map(name => name.replace(/\/$/, ''))
    .filter(phone => PHONE.test(phone))
  await Promise.all(
    people.map(async phone => {
      add_node('Person', phone)
      const grants = await grants_or_empty(phone)
      await Promise.all(
        OWN_FOLDERS.map(async sub => {
          const folder = `people/${phone}/vault/${sub}`
          let listed
          try {
            listed = await storage.walk_meta(folder)
          } catch (error) {
            log(`plan graph: skip folder ${folder}: ${error.message}`)
            return
          }
          const names = Object.keys(listed).filter(name =>
            PLAN_PATH.test(`${sub}/${name}`)
          )
          await Promise.all(
            names.map(async name => {
              const key = `${folder}/${name}`
              try {
                const page = await storage.get(key)
                if (!page) return
                const plan = plan_summary(
                  `${sub}/${name}`,
                  text_of(page.body),
                  has_scout(listed, name)
                )
                if (!plan) return
                add_plan(plan.itemid, key, {
                  ...plan,
                  updated: listed[name].updated
                })
                const folder_id = folder_of(key)
                add_node('Folder', folder_id)
                add_edge('OWNS', phone, folder_id)
                add_edge('HOLDS_PLAN', folder_id, plan.itemid)
                if (network.has(phone) && can(null, 'get', key, grants))
                  add_edge('GRANTED_TO', plan.itemid, 'commons')
              } catch (error) {
                log(`plan graph: skip plan ${key}: ${error.message}`)
              }
            })
          )
        })
      )
    })
  )

  const { folders: org_folders = [] } = await storage.list('orgs/')
  const orgs = org_folders
    .map(name => name.replace(/\/$/, ''))
    .filter(name => name.startsWith('+'))
  await Promise.all(
    orgs.map(async name => {
      add_node('Org', name)
      let top_page
      try {
        top_page = await storage.get(`orgs/${name}/members.html`)
      } catch (error) {
        log(`plan graph: skip org ${name} members: ${error.message}`)
        return
      }
      const grants = await grants_or_empty(name)
      /** @type {ReturnType<typeof read_members> | null} */
      let top = null
      try {
        top = top_page ? read_members(text_of(top_page.body)) : null
      } catch (error) {
        log(`plan graph: skip org ${name} members page: ${error.message}`)
        top = null
      }
      const area_of_org = top?.short ?? top?.title ?? name
      for (const phone of top?.members ?? []) {
        add_node('Person', phone)
        add_edge('MEMBER_OF', phone, name)
      }
      const listings = await Promise.all(
        ORG_FOLDERS.map(async sub => {
          const folder = `orgs/${name}/${sub}`
          try {
            return { sub, folder, listed: await storage.walk_meta(folder) }
          } catch (error) {
            log(`plan graph: skip folder ${folder}: ${error.message}`)
            return { sub, folder, listed: {} }
          }
        })
      )
      const member_pages = await read_member_pages(storage, listings, log)
      const plans_by_listing = await Promise.all(
        listings.map(({ sub, folder, listed }) =>
          Promise.all(
            Object.keys(listed)
              .filter(file => PLAN_PATH.test(`${sub}${file}`))
              .map(async file => {
                const key = `${folder}${file}`
                try {
                  const page = await storage.get(key)
                  if (!page) return null
                  const plan = plan_summary(
                    `${sub}${file}`,
                    text_of(page.body),
                    has_scout(listed, file)
                  )
                  return plan ? { plan, key, file } : null
                } catch (error) {
                  log(`plan graph: skip plan ${key}: ${error.message}`)
                  return null
                }
              })
          )
        )
      )
      for (const [at, { listed }] of listings.entries())
        for (const found of plans_by_listing[at]) {
          if (!found) continue
          const { plan, key, file } = found
          add_plan(plan.itemid, key, {
            ...plan,
            area: area_of_org,
            updated: listed[file].updated
          })
          const folder_id = folder_of(key)
          add_node('Folder', folder_id)
          add_edge('HOLDS_ORG', name, folder_id)
          add_edge('HOLDS_PLAN', folder_id, plan.itemid)
          const rest = key.split('/').slice(2, -1)
          let along = top?.members ?? []
          for (let at = 0; at < rest.length; at++) {
            const dir = `orgs/${name}/${rest.slice(0, at + 1).join('/')}`
            if (!member_pages.has(dir)) continue
            const members = member_pages.get(dir) ?? []
            along = along.filter(phone => members.includes(phone))
            add_node('Folder', dir)
            add_edge('NEEDS', plan.itemid, dir)
            for (const phone of members) {
              add_node('Person', phone)
              add_edge('IN_FOLDER', phone, dir)
            }
          }
          if (
            top &&
            can(null, 'get', key, grants, {
              founder: top.founder,
              members: along
            })
          )
            add_edge('GRANTED_TO', plan.itemid, 'commons')
        }
    })
  )
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

const OPEN = `MATCH (p:Person {id: $phone})-[:OWNS]->(:Folder)-[:HOLDS]->(plan:Plan)
RETURN plan.path AS path, plan.summary AS summary, 'mine' AS source
UNION
MATCH (p:Person {id: $phone})-[:MEMBER_OF]->(:Org)-[:HOLDS]->(:Folder)-[:HOLDS]->(plan:Plan)
WHERE NOT EXISTS {
  MATCH (plan)-[:NEEDS]->(need:Folder)
  WHERE NOT EXISTS { MATCH (p)-[:IN_FOLDER]->(need) }
}
RETURN plan.path AS path, plan.summary AS summary, 'org' AS source
UNION
MATCH (plan:Plan)-[:GRANTED_TO]->(:Commons)
RETURN plan.path AS path, plan.summary AS summary, 'commons' AS source`

const COMMONS = `MATCH (plan:Plan)-[:GRANTED_TO]->(:Commons)
RETURN plan.path AS path, plan.summary AS summary`

const ITEM = `MATCH (p:Person {id: $phone})-[:OWNS]->(:Folder)-[:HOLDS]->(plan:Plan)
WHERE plan.id = $itemid
RETURN plan.path AS path
UNION
MATCH (p:Person {id: $phone})-[:MEMBER_OF]->(:Org)-[:HOLDS]->(:Folder)-[:HOLDS]->(plan:Plan)
WHERE plan.id = $itemid
AND NOT EXISTS {
  MATCH (plan)-[:NEEDS]->(need:Folder)
  WHERE NOT EXISTS { MATCH (p)-[:IN_FOLDER]->(need) }
}
RETURN plan.path AS path
UNION
MATCH (plan:Plan)-[:GRANTED_TO]->(:Commons)
WHERE plan.id = $itemid
RETURN plan.path AS path`

const COMMONS_ITEM = `MATCH (plan:Plan)-[:GRANTED_TO]->(:Commons)
WHERE plan.id = $itemid
RETURN plan.path AS path`

const rows_of = json => {
  if (json.error) throw new Error(json.error)
  return json.rows ?? []
}

/**
 * The helper's serve process: one JSON question per line in, one answer per
 * line out, in order.
 * @param {string} helper
 * @param {() => void} on_silent_exit told when the process exits before any answer
 */
const serve_helper = (helper, on_silent_exit) => {
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null
  /** @type {{ resolve: (value: any) => void, reject: (error: Error) => void }[]} */
  let waiting = []
  const stop = () => {
    const proc = child
    child = null
    if (proc) {
      proc.removeAllListeners('exit')
      proc.kill()
    }
    for (const waiting_request of waiting)
      waiting_request.reject(new Error('graph closed'))
    waiting = []
  }
  /** Start the helper serving the graph file. */
  const start = async file => {
    stop()
    const proc = spawn_child(helper, ['serve', file], {
      stdio: ['pipe', 'pipe', 'ignore']
    })
    proc.unref()
    proc.stdin?.on('error', () => {})
    child = proc
    let buffered = ''
    let answers = 0
    proc.on('error', () => {
      if (child === proc) child = null
      for (const { reject } of waiting) reject(new Error('graph helper failed'))
      waiting = []
    })
    proc.stdout?.on('data', chunk => {
      buffered += chunk
      let at
      while ((at = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, at)
        buffered = buffered.slice(at + 1)
        const next = waiting.shift()
        if (!next) continue
        try {
          next.resolve(JSON.parse(line))
          answers++
        } catch (error) {
          next.reject(error)
          stop()
          return
        }
      }
    })
    proc.on('exit', () => {
      if (child !== proc) return
      child = null
      for (const { reject } of waiting) reject(new Error('graph helper exited'))
      waiting = []
      if (answers === 0) on_silent_exit()
    })
    await /** @type {Promise<void>} */ (
      new Promise((resolve, reject) => {
        proc.once('spawn', () => {
          proc.off('error', reject)
          resolve()
        })
        proc.once('error', reject)
      })
    )
  }
  const ask = input =>
    new Promise((resolve, reject) => {
      if (!child?.stdin?.writable) {
        reject(new Error('graph helper is not running'))
        return
      }
      /** @type {{ resolve: (value: any) => void, reject: (error: Error) => void }} */
      const request = {
        resolve: value => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: error => {
          clearTimeout(timer)
          reject(error)
        }
      }
      const timer = setTimeout(() => {
        waiting = waiting.filter(item => item !== request)
        request.reject(new Error('graph query timed out'))
        stop()
      }, QUERY_TIMEOUT_MS)
      timer.unref?.()
      waiting.push(request)
      child.stdin.write(`${JSON.stringify(input)}\n`, error => {
        if (!error) return
        waiting = waiting.filter(item => item !== request)
        request.reject(error)
      })
    })
  return {
    start,
    ask,
    stop,
    get running() {
      return child !== null
    }
  }
}

export const watch_writes = (storage, touch, matches, log) =>
  watch_storage(storage, touch, log, matches)

/**
 * Runs the helper over one graph file, rebuilding it on writes.
 * @param {{ storage: import('./server.js').SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, log?: (line: string) => void, helper?: string }} options
 */
export const plan_graph = ({
  storage,
  rights,
  log = () => {},
  helper = HELPER
}) => {
  /** @type {string | null} */
  let dir = null
  /** @type {string | null} */
  let file = null
  /** @type {Promise<void> | null} */
  let started = null
  /** @type {Promise<void> | null} */
  let rebuilding = null
  let dirty = false
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {string | null} */
  let current_rev = null
  let retry_ms = RETRY_MIN_MS
  let closed = false
  let unwatch = () => {}
  const serve = serve_helper(helper, () => {
    dirty = true
  })
  const on_exit = () => serve.stop()
  process.once('exit', on_exit)
  const touch = path => {
    if (closed || !affects_graph(path)) return
    dirty = true
    schedule()
  }
  unwatch = watch_storage(storage, touch, log)

  const build = async () => {
    if (closed) throw new Error('graph closed')
    if (!dir) dir = await mkdtemp(join(tmpdir(), 'sync-graph-'))
    if (!file) file = join(dir, 'plans.rl')
    const revision = await read_revision(storage)
    const graph = await build_plan_graph(storage, rights, log)
    if (closed) throw new Error('graph closed')
    const result = spawn_sync(helper, ['build', file], {
      input: JSON.stringify(graph),
      encoding: 'utf8',
      timeout: BUILD_TIMEOUT_MS
    })
    if (result.error) throw result.error
    if (result.status !== 0)
      throw new Error(result.stderr || 'plan graph build failed')
    await storage.put(PLAN_GRAPH_KEY, await read_file(file), {
      meta: { revision }
    })
    if (closed) throw new Error('graph closed')
    await serve.start(/** @type {string} */ (file))
    current_rev = revision
    retry_ms = RETRY_MIN_MS
  }
  const rebuild = async () => {
    if (!rebuilding)
      rebuilding = build().finally(() => {
        rebuilding = null
      })
    await rebuilding
  }
  const ensure = async () => {
    if (closed) throw new Error('graph closed')
    if (!started)
      started = (async () => {
        const saved = await storage.get(PLAN_GRAPH_KEY)
        if (!saved) {
          await rebuild()
          return
        }
        dir = await mkdtemp(join(tmpdir(), 'sync-graph-'))
        file = join(dir, 'plans.rl')
        await write_file(file, saved.body)
        current_rev = saved.meta?.revision ?? (await read_revision(storage))
        await serve.start(file)
      })().catch(error => {
        started = null
        throw error
      })
    await started
    const settle = async attempts => {
      if (attempts >= ENSURE_TRIES) return
      const revision = await read_revision(storage)
      if (dirty || revision !== current_rev) {
        dirty = false
        try {
          await rebuild()
        } catch (error) {
          dirty = true
          schedule(Math.min(retry_ms, RETRY_MAX_MS))
          retry_ms = Math.min(retry_ms * 2, RETRY_MAX_MS)
          throw error
        }
        await settle(attempts + 1)
        return
      }
      if (!rebuilding) return
      await rebuilding
      await settle(attempts + 1)
    }
    await settle(0)
    if (!serve.running) await serve.start(/** @type {string} */ (file))
  }
  const schedule = (delay = SETTLE_MS) => {
    if (closed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (!dirty) return
      dirty = false
      void rebuild().catch(error => {
        if (closed) return
        dirty = true
        log(`plan graph: ${error.message}`)
        schedule(Math.min(retry_ms, RETRY_MAX_MS))
        retry_ms = Math.min(retry_ms * 2, RETRY_MAX_MS)
      })
    }, delay)
    timer.unref?.()
  }
  const run = async (cypher, params = {}, tries = 0) => {
    await ensure()
    try {
      if (!serve.running) await serve.start(/** @type {string} */ (file))
      return await serve.ask({ cypher, params })
    } catch (error) {
      if (
        tries === QUERY_TRIES - 1 ||
        error.message === 'graph query timed out'
      )
        throw error
      await pause(QUERY_RETRY_MS * (tries + 1))
      return run(cypher, params, tries + 1)
    }
  }
  return {
    async plans_for(phone) {
      const json = await run(OPEN, { phone })
      return rows_of(json).map(([path, summary, source]) => ({
        ...JSON.parse(summary),
        path,
        source
      }))
    },
    async commons_plans() {
      const json = await run(COMMONS)
      return rows_of(json).map(([path, summary]) => ({
        ...JSON.parse(summary),
        path
      }))
    },
    async item_path(phone, itemid) {
      if (!itemid) return null
      const json = phone
        ? await run(ITEM, { phone, itemid })
        : await run(COMMONS_ITEM, { itemid })
      return rows_of(json)[0]?.[0] ?? null
    },
    touch,
    async rebuild() {
      dirty = false
      await rebuild()
    },
    async close() {
      closed = true
      process.off('exit', on_exit)
      unwatch()
      if (timer) clearTimeout(timer)
      timer = null
      dirty = false
      serve.stop()
      if (rebuilding) await rebuilding.catch(() => {})
      await revision_written(storage)
      if (dir) await rm(dir, { recursive: true, force: true })
      dir = null
      file = null
      started = null
    }
  }
}
