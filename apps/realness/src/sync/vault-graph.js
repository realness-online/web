/**
 * k3: one Relate graph per person vault or org. Sync appends each page change
 * to a shared change log, and each copy applies new entries without a full
 * rebuild.
 */
import { spawnSync as spawn_sync } from 'node:child_process'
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
import { item_html, read_items } from '#root/lib/items.js'
import { dag, decisions } from '#root/src/dashboard/graph-text.js'
import { read_frontmatter } from '#root/src/sync/frontmatter.js'
import { PLAN_PATH } from '#root/src/sync/vault-plans.js'
import { text_of } from '#root/src/sync/orgs.js'
import { watch_writes } from '#root/src/sync/plan-graph.js'

const HELPER = join(
  dirname(file_url_to_path(import.meta.url)),
  '../../server/sync/graph-helper/target/release/sync-graph-helper'
)

const GRAPH_FILE = 'graph.rl'
const GRAPH_LOG = 'graph-log.html'
const LOG_TYPE = 'graph-change'
const LOG_TRIES = 8
const PAUSE_MS = 30

/** @param {number} ms */
const pause = ms =>
  new Promise(done => {
    setTimeout(done, ms)
  })

/** Graph owner and shared keys for a storage path, or null. */
const vault_graph_path = path => {
  const match = /^(people|orgs)\/(\+[^/]+)\/(.+)$/.exec(path)
  if (!match) return null
  const [, space, owner, rest] = match
  if (
    rest === GRAPH_FILE ||
    rest === GRAPH_LOG ||
    rest.startsWith('graph-log/')
  )
    return null
  const root = `${space}/${owner}`
  return {
    owner: root,
    graph: `${root}/${GRAPH_FILE}`,
    log: `${root}/${GRAPH_LOG}`,
    path
  }
}

const owner_of_key = key =>
  key.endsWith(`/${GRAPH_FILE}`) ? key.slice(0, -GRAPH_FILE.length - 1) : key

/** The graph file and log page for an owner key such as `people/+A`. */
const graph_of_owner = owner => ({
  owner,
  graph: `${owner}/${GRAPH_FILE}`,
  log: `${owner}/${GRAPH_LOG}`
})

const has_tag = (text, tag) =>
  new RegExp(`^\\s{2}-\\s*"?${tag}"?\\s*$`, 'm').test(text)

const note_kind = (text, rel) =>
  has_tag(text, 'clippings') || rel.startsWith('Clippings/')
    ? 'clipping'
    : 'note'

const note_source = (data, text) => {
  if (typeof data.source === 'string' && data.source) return data.source
  const inline = text.match(/^github:\s*"?([^"\n]+)"?/m)?.[1]
  const github =
    typeof data.github === 'string' && data.github
      ? data.github
      : (inline ?? '')
  return github ? `https://github.com/${github}` : ''
}

const related_address = href => {
  if (href.includes('#/+')) return href.slice(href.indexOf('#') + 1)
  if (href.startsWith('/+')) return href
  return ''
}

const plan_change = (path, rel, text) => {
  const { data } = read_frontmatter(text)
  const itemid =
    typeof data.itemid === 'string' && data.itemid ? data.itemid : path
  const title = text.match(/^# (.+)$/m)?.[1]?.trim() || itemid
  const { nodes, edges } = dag(text)
  const decided = decisions(text)
  const at = id => `${itemid}#${id}`
  const related = Array.isArray(data.related) ? data.related : []
  const linked = related.flatMap(entry => {
    const address = related_address(String(entry.href ?? ''))
    return address ? [{ from: itemid, to: address, kind: 'related' }] : []
  })
  return {
    op: 'replace',
    file: path,
    nodes: [
      { id: itemid, kind: 'plan', label: title },
      ...nodes.map(node => ({
        id: at(node.id),
        kind: node.kind,
        label: node.label
      })),
      ...decided.map((label, i) => ({
        id: `${itemid}#decision-${i + 1}`,
        kind: 'decision',
        label
      }))
    ],
    edges: [
      ...nodes.map(node => ({
        from: itemid,
        to: at(node.id),
        kind: 'contains'
      })),
      ...decided.map((_, i) => ({
        from: itemid,
        to: `${itemid}#decision-${i + 1}`,
        kind: 'decides'
      })),
      ...edges.map(edge => ({
        from: at(edge.from),
        to: at(edge.to),
        kind: 'precedes'
      })),
      ...linked
    ]
  }
}

const note_change = (path, rel, text, owner) => {
  const { data } = read_frontmatter(text)
  const itemid =
    typeof data.itemid === 'string' && data.itemid ? data.itemid : path
  const title = text.match(/^# (.+)$/m)?.[1]?.trim() || itemid
  const kind = note_kind(text, rel)
  const source = note_source(data, text)
  const base = owner.startsWith('orgs/') ? rel : rel.replace(/^vault\//, '')
  const nodes = [{ id: itemid, kind, label: title }]
  const edges = []
  if (source) {
    nodes.push({
      id: source,
      kind: 'source',
      label: source.match(/^https?:\/\/([^/]+)/)?.[1] ?? source
    })
    edges.push({ from: itemid, to: source, kind: 'sourced' })
  }
  return { op: 'replace', file: path, nodes, edges, base }
}

/** Graph operations for one vault page. */
const page_change = (path, body, owner) => {
  if (!path.endsWith('.md')) return null
  const rel = owner.startsWith('orgs/')
    ? path.slice(owner.length + 1)
    : path.slice(`${owner}/vault/`.length)
  const inner = owner.startsWith('orgs/') ? rel : rel
  const text = text_of(Buffer.from(body))
  if (PLAN_PATH.test(inner)) return plan_change(path, rel, text)
  if (
    owner.startsWith('orgs/')
      ? /^Projects\/|^Archive\/Projects\//.test(rel)
      : /^Projects\/|^Archive\/Projects\//.test(rel) ||
        /^(?:Resources|Clippings|Areas)\//.test(rel)
  )
    return note_change(path, rel, text, owner)
  return null
}

const read_log = async (storage, key) => {
  const page = await storage.get(key)
  const html = page ? text_of(page.body) : ''
  return { page, entries: read_items(html, LOG_TYPE) }
}

const append_change = async (
  storage,
  { owner, graph, log },
  path,
  log_line,
  attempt = 0
) => {
  const { page } = await read_log(storage, log)
  const id = random_uuid()
  const next = `${page ? text_of(page.body) : ''}${item_html(LOG_TYPE, {
    id,
    graph,
    path
  })}`
  try {
    await storage.put(
      log,
      next,
      page ? { if_version: page.version } : { if_absent: true }
    )
    return id
  } catch (error) {
    if (attempt === LOG_TRIES - 1) {
      log_line(`vault graph: ${owner} ${error.message}`)
      return null
    }
    await pause(PAUSE_MS * (attempt + 1))
    return append_change(
      storage,
      { owner, graph, log },
      path,
      log_line,
      attempt + 1
    )
  }
}

const run_helper = (helper, command, file, input) => {
  const result = spawn_sync(helper, [command, file], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5000
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(result.stderr || `vault graph ${command} failed`)
  return command === 'query' ? JSON.parse(result.stdout) : null
}

/**
 * One sync copy's per-vault graphs. Writes go to the shared log; each query
 * catches up from that log and applies the new entries to its local file.
 * @param {{ storage: import('./server.js').SyncStorage, log?: (line: string) => void, helper?: string }} options
 */
export const vault_graph = ({ storage, log = () => {}, helper = HELPER }) => {
  /** @type {Map<string, { dir: string, file: string, applied: Set<string> }>} */
  const locals = new Map()
  let closed = false
  const unwatch = watch_writes(
    storage,
    async path => {
      const found = vault_graph_path(path)
      if (!found) return
      await append_change(storage, found, path, log)
    },
    path => Boolean(vault_graph_path(path)),
    log
  )
  const local_for = async owner => {
    let local = locals.get(owner)
    if (local) return local
    const dir = await mkdtemp(join(tmpdir(), 'sync-vault-graph-'))
    const file = join(dir, GRAPH_FILE)
    const keys = graph_of_owner(owner)
    const saved = await storage.get(keys.graph)
    local = { dir, file, applied: new Set() }
    locals.set(owner, local)
    if (saved) {
      await write_file(file, saved.body)
      const { entries } = await read_log(storage, keys.log)
      for (const entry of entries)
        if (entry.graph === keys.graph && entry.id) local.applied.add(entry.id)
    } else run_helper(helper, 'build', file, { nodes: [], edges: [] })

    return local
  }
  const sync = async owner_key => {
    if (closed) throw new Error('graph closed')
    const owner = owner_of_key(owner_key)
    const local = await local_for(owner)
    const keys = graph_of_owner(owner)
    const { entries } = await read_log(storage, keys.log)
    const fresh = entries.filter(
      entry =>
        entry.graph === keys.graph && entry.id && !local.applied.has(entry.id)
    )
    if (!fresh.length) return local
    const ops = (
      await Promise.all(
        fresh.map(async entry => {
          const page = await storage.get(entry.path).catch(() => null)
          if (!page) return { op: 'delete', file: entry.path }
          return page_change(entry.path, text_of(page.body), owner)
        })
      )
    ).filter(Boolean)
    if (ops.length) run_helper(helper, 'change', local.file, { ops })
    for (const entry of fresh) local.applied.add(entry.id)
    if (ops.length) {
      const body = await read_file(local.file)
      const current = await storage.get(keys.graph)
      await storage
        .put(
          keys.graph,
          body,
          current ? { if_version: current.version } : { if_absent: true }
        )
        .catch(async () => {
          await storage.put(keys.graph, body)
        })
    }
    return local
  }
  return {
    async query(owner_key, cypher, params = {}) {
      const local = await sync(owner_key)
      return run_helper(helper, 'query', local.file, { cypher, params })
    },
    touch(path) {
      const found = vault_graph_path(path)
      if (!found) return null
      return append_change(storage, found, path, log)
    },
    async close() {
      closed = true
      unwatch()
      await Promise.all(
        [...locals.values()].map(local =>
          rm(local.dir, { recursive: true, force: true })
        )
      )
      locals.clear()
    }
  }
}
