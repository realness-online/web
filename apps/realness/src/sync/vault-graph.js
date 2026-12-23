/**
 * k3/k4: one Relate graph per person vault or org. Sync appends each page
 * change to a shared change log, and each copy applies new entries without a
 * full rebuild. Sessions become nodes with `touched` edges to plans.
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
import { basename, dirname, join, posix } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { item_html, read_items } from '#root/lib/items.js'
import { dag, decisions } from '#root/src/dashboard/graph-text.js'
import { read_frontmatter } from '#root/src/sync/frontmatter.js'
import { is_plan_path } from '#root/src/sync/vault-plans.js'
import { watch_writes } from '#root/src/sync/plan-graph.js'
import {
  plan_patterns,
  session_hits,
  session_itemid,
  session_rows,
  page_text
} from './session-store.js'

const HELPER = join(
  dirname(file_url_to_path(import.meta.url)),
  '../../server/sync/graph-helper/target/release/sync-graph-helper'
)

const GRAPH_FILE = 'graph.rl'
const GRAPH_LOG = 'graph-log.html'
const GRAPH_VERSION = 5
const META_TYPE = 'graph-meta'
const LOG_TYPE = 'graph-change'
const LOG_TRIES = 8
const PAUSE_MS = 30
const SESSION_BATCH = 16
const HELP_TIMEOUT = 60_000
const ALL_TIMEOUT = 5_000
const HELPER_OUTPUT_MAX = 64_000_000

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

const meta_key = owner => `indexes/graph/${owner}.html`
const meta_page = (version, applied) =>
  `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Graph version</title></head>
<body><main>${item_html(META_TYPE, {
    version: String(version),
    applied: String(applied)
  })}</main></body>
</html>
`

const read_meta = async (storage, owner) => {
  const file = await storage
    .get(meta_key(owner), { fast: true })
    .catch(() => null)
  if (!file) return { version: 0, applied: 0 }
  const [meta] = read_items(String(file.body), META_TYPE)
  return {
    version: Number(meta?.version ?? 0),
    applied: Number(meta?.applied ?? 0)
  }
}

const write_meta = async (storage, owner, applied) => {
  await storage
    .put(meta_key(owner), meta_page(GRAPH_VERSION, applied))
    .catch(() => null)
}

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

const rel_of = (path, owner) =>
  owner.startsWith('orgs/')
    ? path.slice(owner.length + 1)
    : path.slice(`${owner}/vault/`.length)

const is_note_rel = (rel, owner) =>
  owner.startsWith('orgs/')
    ? /^(?:Archive\/)?Projects\//.test(rel)
    : /^(?:Resources|Clippings|Areas)\//.test(rel) ||
      /^(?:Archive\/)?Projects\//.test(rel)

const related_address = (href, path, paths) => {
  if (href.includes('#/+')) return href.slice(href.indexOf('#') + 1)
  if (href.startsWith('/+')) return href
  if (/^https?:/.test(href) || !href || href.startsWith('#')) return ''
  const target = posix.normalize(posix.join(posix.dirname(path), href))
  return paths.get(target)?.id ?? ''
}

const plan_change = (path, rel, text, paths) => {
  const { data } = read_frontmatter(text)
  const itemid =
    typeof data.itemid === 'string' && data.itemid ? data.itemid : path
  const title = text.match(/^# (.+)$/m)?.[1]?.trim() || itemid
  const { nodes, edges } = dag(text)
  const decided = decisions(text)
  const at = id => `${itemid}#${id}`
  const related = Array.isArray(data.related)
    ? data.related.filter(entry => typeof entry === 'object')
    : []
  const linked = related.flatMap(entry => {
    const address = related_address(String(entry.href ?? ''), path, paths)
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
  const title =
    (typeof data.title === 'string' && data.title.trim()) ||
    text.match(/^# (.+)$/m)?.[1]?.trim() ||
    itemid
  const kind = note_kind(text, rel)
  const source = note_source(data, text)
  const base = owner.startsWith('orgs/') ? rel : rel.replace(/^vault\//, '')
  const created = typeof data.created === 'string' ? data.created : ''
  const nodes = [{ id: itemid, kind, label: title, ts: created }]
  const edges = []
  if (source) {
    nodes.push({
      id: source,
      kind: 'source',
      label: source.match(/^https?:\/\/([^/]+)/)?.[1] ?? source,
      ts: ''
    })
    edges.push({ from: itemid, to: source, kind: 'sourced' })
  }
  const tags = Array.isArray(data.tags) ? data.tags : []
  for (const tag of new Set(
    tags
      .filter(tag => typeof tag === 'string')
      .map(tag => tag.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean)
  ))
    edges.push({ from: itemid, to: `tag:${tag}`, kind: 'tagged' })
  return { op: 'replace', file: path, nodes, edges, base }
}

const plan_list = (owner, paths) =>
  [...paths]
    .filter(([file, node]) => node.kind === 'plan' && file.endsWith('.md'))
    .map(([file, node]) => ({
      id: node.id,
      patterns: plan_patterns(rel_of(file, owner)).map(pattern =>
        pattern.toLowerCase()
      )
    }))

const touched_plans = (hits, plans) => {
  const matched = new Map()
  for (const { ts, tokens } of hits)
    for (const plan of plans) {
      if (
        !tokens.some(token =>
          plan.patterns.some(pattern => token.includes(pattern))
        )
      )
        continue
      const last = matched.get(plan.id)
      if (!last || ts > last) matched.set(plan.id, ts)
    }
  return matched
}

const session_matches = (hits, plans) => {
  const matched = touched_plans(hits, plans)
  const ts = [...matched.values()].sort().at(-1) ?? ''
  return { matched, ts }
}

const session_name = path => basename(path).replace(/\.html(?:\.gz)?$/, '')

const session_change = (path, body, owner, plans) => {
  const html = page_text(Buffer.from(body))
  const hits = session_hits(html)
  const { matched, ts } = session_matches(hits, plans)
  if (!matched.size) return { op: 'replace', file: path, nodes: [], edges: [] }
  const id = session_itemid(html) || `session:${session_name(path)}`
  return {
    op: 'replace',
    file: path,
    nodes: [
      {
        id,
        kind: 'session',
        label: session_name(path),
        ts
      }
    ],
    edges: [...matched.keys()].map(plan_id => ({
      from: id,
      to: plan_id,
      kind: 'touched'
    }))
  }
}

const page_change = (path, body, owner, state) => {
  if (path.endsWith('.md')) {
    const rel = rel_of(path, owner)
    const text = page_text(Buffer.from(body))
    if (is_plan_path(rel)) return plan_change(path, rel, text, state.paths)
    if (is_note_rel(rel, owner)) return note_change(path, rel, text, owner)
    return null
  }
  if (
    owner.startsWith('people/') &&
    /^people\/[^/]+\/vault\/Sessions\/[^/]+\.html(?:\.gz)?$/.test(path)
  )
    return session_change(path, body, owner, plan_list(owner, state.paths))
}

const update_state = (state, path, op) => {
  state.paths.delete(path)
  if (!op || op.op === 'delete' || !op.nodes?.length) return
  const node = op.nodes.find(entry => entry.kind !== 'session')
  if (node) state.paths.set(path, { id: node.id, kind: node.kind })
}

const read_log = async (storage, key) => {
  const page = await storage.get(key)
  const html = page ? page_text(page.body) : ''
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
  const next = `${page ? page_text(page.body) : ''}${item_html(LOG_TYPE, {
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
  const timeout = command === 'change' ? HELP_TIMEOUT : ALL_TIMEOUT
  const result = spawn_sync(helper, [command, file], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout,
    maxBuffer: HELPER_OUTPUT_MAX
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(result.stderr || `vault graph ${command} failed`)
  return command === 'query' ? JSON.parse(result.stdout) : null
}

const save_graph = async (storage, keys, file) => {
  const body = await read_file(file)
  try {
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
  } catch (error) {
    if (!/belongs to production/.test(error.message)) throw error
  }
}

const load_paths = (helper, file) => {
  const result = run_helper(helper, 'query', file, {
    cypher: 'MATCH (n:N) RETURN n.id, n.file, n.kind',
    params: {}
  })
  return new Map(
    result.rows.map(([id, path, kind]) => [
      String(path),
      { id: String(id), kind: String(kind) }
    ])
  )
}

const md_state = async (storage, owner, paths) => {
  const prefix = owner.startsWith('orgs/') ? `${owner}/` : `${owner}/vault/`
  const listed = await storage.walk(prefix)
  const names = Object.keys(listed).filter(name => name.endsWith('.md'))
  const pages = []
  for (let at = 0; at < names.length; at += SESSION_BATCH) {
    const batch = names.slice(at, at + SESSION_BATCH)
    // eslint-disable-next-line no-await-in-loop -- bounded page reads
    const found = await Promise.all(
      batch.map(async name => {
        const page = await storage.get(`${prefix}${name}`).catch(() => null)
        return page ? [name, page_text(page.body)] : null
      })
    )
    pages.push(...found.filter(Boolean))
  }
  for (const [name, text] of pages) {
    const path = `${prefix}${name}`
    const rel = rel_of(path, owner)
    if (is_plan_path(rel)) {
      const { data } = read_frontmatter(text)
      const id =
        typeof data.itemid === 'string' && data.itemid ? data.itemid : path
      paths.set(path, { id, kind: 'plan' })
    } else if (is_note_rel(rel, owner)) {
      const { data } = read_frontmatter(text)
      const id =
        typeof data.itemid === 'string' && data.itemid ? data.itemid : path
      paths.set(path, { id, kind: note_kind(text, rel) })
    }
  }
  const ops = []
  for (const [name, text] of pages) {
    const path = `${prefix}${name}`
    const rel = rel_of(path, owner)
    if (is_plan_path(rel)) ops.push(plan_change(path, rel, text, paths))
    else if (is_note_rel(rel, owner))
      ops.push(note_change(path, rel, text, owner))
  }
  return { ops }
}

const session_ops = async (storage, owner, paths, log) => {
  if (!owner.startsWith('people/')) return []
  const rows = await session_rows({
    storage,
    owner: owner.slice('people/'.length),
    log
  })
  const plans = plan_list(owner, paths)
  const ops = []
  for (const [name, row] of rows) {
    const path = `${owner}/vault/Sessions/${name}`
    const { matched, ts } = session_matches(row.hits, plans)
    if (!matched.size) continue
    const id = row.id || `session:${session_name(name)}`
    ops.push({
      op: 'replace',
      file: path,
      nodes: [{ id, kind: 'session', label: session_name(name), ts }],
      edges: [...matched.keys()].map(plan_id => ({
        from: id,
        to: plan_id,
        kind: 'touched'
      }))
    })
  }
  return ops
}

const rebuild = async ({ storage, owner, helper, local, log, applied }) => {
  run_helper(helper, 'build', local.file, { nodes: [], edges: [] })
  const state = { paths: new Map() }
  const { ops } = await md_state(storage, owner, state.paths)
  const sessions = await session_ops(storage, owner, state.paths, log)
  const all = [...ops, ...sessions]
  if (all.length) run_helper(helper, 'change', local.file, { ops: all })
  local.paths = state.paths
  const keys = graph_of_owner(owner)
  await save_graph(storage, keys, local.file)
  await write_meta(storage, owner, applied)
}

/**
 * One sync copy's per-vault graphs. Writes go to the shared log; each query
 * catches up from that log and applies the new entries to its local file.
 * @param {{ storage: import('./server.js').SyncStorage, log?: (line: string) => void, helper?: string }} options
 */
export const vault_graph = ({ storage, log = () => {}, helper = HELPER }) => {
  /** @typedef {{ dir: string, file: string, applied: Set<string>, paths: Map<string, { id: string, kind: string }> }} LocalGraph */
  /** @type {Map<string, Promise<LocalGraph>>} */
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
  /** @param {string} owner */
  const load_local = async owner => {
    const dir = await mkdtemp(join(tmpdir(), 'sync-vault-graph-'))
    const file = join(dir, GRAPH_FILE)
    const keys = graph_of_owner(owner)
    const local = { dir, file, applied: new Set(), paths: new Map() }
    const [saved, meta, { entries }] = await Promise.all([
      storage.get(keys.graph),
      read_meta(storage, owner),
      read_log(storage, keys.log)
    ])
    let applied = entries.length
    if (saved && meta.version >= GRAPH_VERSION) {
      const { applied: saved_applied } = meta
      await write_file(file, saved.body)
      local.paths = load_paths(helper, file)
      applied = saved_applied
    } else await rebuild({ storage, owner, helper, local, log, applied })
    for (const entry of entries.slice(0, applied))
      if (entry.graph === keys.graph && entry.id) local.applied.add(entry.id)
    return local
  }
  /** @param {string} owner */
  const local_for = owner => {
    let pending = locals.get(owner)
    if (!pending) {
      pending = load_local(owner).catch(error => {
        locals.delete(owner)
        throw error
      })
      locals.set(owner, pending)
    }
    return pending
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
    const latest = new Map()
    for (const entry of fresh) latest.set(entry.path, entry)
    const ordered = [...latest.values()].sort(
      (a, b) =>
        Number(/Sessions\//.test(a.path)) - Number(/Sessions\//.test(b.path))
    )
    const pages = await Promise.all(
      ordered.map(entry => storage.get(entry.path).catch(() => null))
    )
    const state = { paths: local.paths }
    const ops = []
    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i]
      const page = pages[i]
      const op = page
        ? page_change(entry.path, page.body, owner, state)
        : { op: 'delete', file: entry.path }
      if (op) {
        ops.push(op)
        update_state(state, entry.path, op)
      }
    }
    if (ops.length) run_helper(helper, 'change', local.file, { ops })
    for (const entry of fresh) local.applied.add(entry.id)
    if (ops.length) {
      await save_graph(storage, keys, local.file)
      await write_meta(storage, owner, entries.length)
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
        [...locals.values()].map(async pending => {
          const local = await pending.catch(() => null)
          if (local) await rm(local.dir, { recursive: true, force: true })
        })
      )
      locals.clear()
    }
  }
}
