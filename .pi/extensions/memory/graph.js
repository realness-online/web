/**
 * Graph Memory: plan DAGs and session links, beside the FTS5 index.
 *
 * `remember` finds turns by words. This adds the links words cannot follow:
 * a plan to its nodes and gates, a plan to the plans it names, and a session
 * to each plan its turns touched. Pages stay the source of truth; these tables
 * rebuild from them.
 */
import { existsSync as exists_sync, readdirSync as readdir_sync, readFileSync as read_file_sync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { gunzipSync as gunzip_sync } from 'node:zlib'

/** @typedef {{ id: string; kind: string; label: string; file?: string }} GraphNode */
/** @typedef {{ from: string; to: string; kind: string; label?: string; ts?: string }} GraphLink */

const ARROW = /\s*(?:-->|-\.->|==>|---)\s*(?:\|([^|]*)\|\s*)?/
const NODE_ID = /^([a-zA-Z][a-zA-Z0-9_]*)/

/**
 * The frontmatter fields the graph needs.
 * @param {string} text
 * @returns {{ itemid?: string; related: { title: string; href: string }[] }}
 */
export const front_matter = text => {
  const block = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  const itemid = block.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1]
  const related = []
  for (const m of block.matchAll(/-\s*title:\s*(.+)\n\s*href:\s*(.+)/g))
    related.push({ title: m[1].trim(), href: m[2].trim() })
  return { itemid, related }
}

/**
 * The decisions a plan records: each bullet under a `### Decisions` heading,
 * up to the next heading.
 * @param {string} text
 * @returns {string[]}
 */
export const decisions = text => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => /^#{2,3}\s+Decisions\b/i.test(line))
  if (start < 0) return []
  const out = []
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line)) break
    const bullet = line.match(/^[-*]\s+(.+)$/)
    if (bullet) out.push(bullet[1].trim())
    else if (out.length && line.trim()) out[out.length - 1] += ` ${line.trim()}`
  }
  return out.map(text => text.replace(/\s+/g, ' '))
}

/**
 * Nodes and edges in every mermaid fence of a plan.
 * @param {string} text
 * @returns {{ nodes: { id: string; kind: 'node' | 'gate'; label: string }[]; edges: { from: string; to: string; label?: string }[] }}
 */
export const dag = text => {
  const nodes = new Map()
  const edges = []
  for (const fence of text.matchAll(/```mermaid\n([\s\S]*?)```/g))
    for (const raw of fence[1].split('\n')) {
      const line = raw.trim()
      if (!line || /^(flowchart|graph|classDef|class|%%|style|linkStyle)\b/.test(line)) continue
      for (const m of line.matchAll(/([a-zA-Z][a-zA-Z0-9_]*)\s*(\[+"?|\{\{"?|\(+"?)([^"\]})]*)/g))
        if (!nodes.has(m[1]))
          nodes.set(m[1], { id: m[1], kind: m[2].startsWith('{{') ? 'gate' : 'node', label: m[3].trim() })
      const parts = line.split(ARROW)
      for (let i = 0; i + 2 < parts.length; i += 2) {
        const from = parts[i].trim().match(NODE_ID)?.[1]
        const to = parts[i + 2].trim().match(NODE_ID)?.[1]
        if (from && to) edges.push({ from, to, ...(parts[i + 1] ? { label: parts[i + 1].trim() } : {}) })
      }
    }
  return { nodes: [...nodes.values()], edges }
}

/**
 * The graph of one plan file, keyed by its itemid.
 * @param {string} path absolute
 * @param {string} root
 * @returns {{ nodes: GraphNode[]; edges: GraphLink[] }}
 */
const plan_graph = (path, root) => {
  const text = read_file_sync(path, 'utf8')
  const { itemid, related } = front_matter(text)
  const plan = itemid ?? relative(root, path)
  const title = text.match(/^# (.+)$/m)?.[1] ?? plan
  const { nodes, edges } = dag(text)
  const decided = decisions(text)
  const at = id => `${plan}#${id}`
  const decision_node = i => `${plan}#decision-${i + 1}`
  const address = href => {
    if (/^https?:/.test(href)) return href
    if (href.includes('#/+')) return href.slice(href.indexOf('#') + 1)
    const full = join(dirname(path), href)
    return exists_sync(full) && full.endsWith('.md')
      ? (front_matter(read_file_sync(full, 'utf8')).itemid ?? relative(root, full))
      : relative(root, full)
  }
  return {
    nodes: [
      { id: plan, kind: 'plan', label: title, file: relative(root, path) },
      ...nodes.map(n => ({ id: at(n.id), kind: n.kind, label: n.label })),
      ...decided.map((label, i) => ({ id: decision_node(i), kind: 'decision', label }))
    ],
    edges: [
      ...nodes.map(n => ({ from: plan, to: at(n.id), kind: 'contains' })),
      ...decided.map((_, i) => ({ from: plan, to: decision_node(i), kind: 'decides' })),
      ...edges.map(e => ({ from: at(e.from), to: at(e.to), kind: 'precedes', ...(e.label ? { label: e.label } : {}) })),
      ...related.map(r => ({ from: plan, to: address(r.href), kind: 'related', label: r.title }))
    ]
  }
}

/**
 * Plan folders: the person's vault and every org's Projects.
 * @param {string} root
 */
const plan_folders = root => [
  join(root, 'vault/Projects'),
  ...(exists_sync(join(root, 'orgs')) ? readdir_sync(join(root, 'orgs')) : [])
    .filter(name => name.startsWith('+'))
    .map(name => join(root, 'orgs', name, 'Projects'))
    .filter(exists_sync)
]

/**
 * Every plan file: each `<name>.md`, each `<Folder>/index.md`, and each plan
 * inside a plan folder, at any depth.
 * @param {string} root
 * @returns {string[]} absolute paths
 */
export const plan_paths = root =>
  plan_folders(root)
    .filter(exists_sync)
    .flatMap(folder => {
      const walk = (dir, top = false) => {
        const out = []
        for (const entry of readdir_sync(dir, { withFileTypes: true })) {
          if (entry.isFile() && top && entry.name.endsWith('.md')) out.push(join(dir, entry.name))
          else if (entry.isDirectory()) {
            const index = join(dir, entry.name, 'index.md')
            if (exists_sync(index)) out.push(index, ...walk(join(dir, entry.name)))
          }
        }
        return out
      }
      return walk(folder, true)
    })
    .filter((path, i, all) => all.indexOf(path) === i)

/**
 * The graph of every plan.
 * @param {string} root
 * @returns {{ nodes: GraphNode[]; edges: GraphLink[] }}
 */
const all_plans = root => {
  const graphs = plan_paths(root).map(path => plan_graph(path, root))
  return { nodes: graphs.flatMap(g => g.nodes), edges: graphs.flatMap(g => g.edges) }
}

const note_folders = root => [join(root, 'vault/Resources'), join(root, 'vault/Clippings'), join(root, 'vault/Areas')]

const note_paths = root =>
  note_folders(root)
    .filter(exists_sync)
    .flatMap(folder => {
      const walk = dir => {
        const out = []
        for (const entry of readdir_sync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue
          const full = join(dir, entry.name)
          if (entry.isDirectory()) out.push(...walk(full))
          else if (entry.name.endsWith('.md')) out.push(full)
        }
        return out
      }
      return walk(folder)
    })

/**
 * The frontmatter tags of a note.
 * @param {string} text
 * @returns {string[]}
 */
const note_tags = text => {
  const lines = text.split('\n')
  const at = lines.findIndex(line => /^tags:/.test(line))
  if (at < 0) return []
  const inline = lines[at].slice(5).trim()
  if (inline.startsWith('['))
    return inline
      .slice(1, -1)
      .split(',')
      .map(item => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  const tags = []
  for (let i = at + 1; i < lines.length && /^\s+-\s*/.test(lines[i]); i++)
    tags.push(lines[i].replace(/^\s+-\s*/, '').replace(/^["']|["']$/g, ''))
  return tags
}

const note_field = (text, name) =>
  text
    .match(/^---\n([\s\S]*?)\n---/)?.[1]
    ?.match(new RegExp(`^${name}:\\s*"?([^"\\n]+)"?`, 'm'))?.[1]
    ?.trim() ?? ''

/**
 * The graph of one note: its type and the source it links to.
 * @param {string} path absolute
 * @param {string} root
 * @returns {{ nodes: GraphNode[]; edges: GraphLink[] }}
 */
const note_graph = (path, root) => {
  const text = read_file_sync(path, 'utf8')
  const file = relative(root, path)
  const title = text.match(/^# (.+)$/m)?.[1]?.trim() || basename(path, '.md')
  const itemid = note_field(text, 'itemid') || file
  const tags = note_tags(text)
  const clipping = tags.includes('clippings') || file.startsWith('vault/Clippings/')
  const github = note_field(text, 'github')
  const source = note_field(text, 'source') || (github ? `https://github.com/${github}` : '')
  /** @type {GraphNode[]} */
  const nodes = [{ id: itemid, kind: clipping ? 'clipping' : 'note', label: title, file }]
  /** @type {GraphLink[]} */
  const edges = []
  if (source) {
    nodes.push({ id: source, kind: 'source', label: source.match(/^https?:\/\/([^/]+)/)?.[1] ?? source })
    edges.push({ from: itemid, to: source, kind: 'sourced' })
  }
  return { nodes, edges }
}

const all_notes = root => {
  const graphs = note_paths(root).map(path => note_graph(path, root))
  return { nodes: graphs.flatMap(g => g.nodes), edges: graphs.flatMap(g => g.edges) }
}

/**
 * The text patterns that mark a turn as touching a plan.
 * @param {string} file repo path
 * @returns {string[]} LIKE patterns
 */
export const touch_patterns = file => {
  const slug = file.endsWith('/index.md') ? basename(dirname(file)) : basename(file, '.md')
  return file.endsWith('/index.md') ? [`%${slug}/index.md%`, `%Projects/${slug}/%`] : [`%${slug}.md%`]
}

/**
 * The full-text phrase that every turn touching a plan holds.
 * @param {string} file repo path
 * @returns {string} FTS5 phrase
 */
const touch_phrase = file => {
  const slug = file.endsWith('/index.md') ? basename(dirname(file)) : basename(file, '.md')
  return `"${slug
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .join(' ')}"`
}

/**
 * The itemid of a session page, or `session:<id>` when no page carries one.
 * @param {string} root
 * @param {string} file
 * @param {string} id
 */
const session_itemid = (root, file, id) => {
  const path = isAbsolute(file) ? file : join(root, file)
  if (!/\.html(?:\.gz)?$/.test(path) || !exists_sync(path)) return `session:${id}`
  const raw = read_file_sync(path)
  const text = (path.endsWith('.gz') ? gunzip_sync(raw) : raw).toString('utf8')
  const tag = text.match(/<article\b[^>]*itemtype="\/sessions\/session"[^>]*>/)?.[0]
  return tag?.match(/itemid="([^"]+)"/)?.[1] ?? `session:${id}`
}

/**
 * Fill the graph tables: plans, nodes, gates, and a session-to-plan link for
 * each plan a session's turns touched.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} root
 * @returns {{ nodes: number; links: number }}
 */
export const build_graph = (db, root, { after_rowid = 0 } = {}) => {
  const plans = all_plans(root)
  const notes = all_notes(root)
  const nodes = [...plans.nodes, ...notes.nodes]
  const edges = [...plans.edges, ...notes.edges]
  db.exec("DELETE FROM graph_node WHERE kind != 'session'; DELETE FROM graph_link WHERE kind != 'touched';")
  const add_node = db.prepare('INSERT OR IGNORE INTO graph_node VALUES (?, ?, ?, ?)')
  const add_link = db.prepare('INSERT INTO graph_link VALUES (?, ?, ?, ?, ?)')
  const drop_links = db.prepare("DELETE FROM graph_link WHERE kind = 'touched' AND from_id = ? AND to_id = ?")
  for (const n of nodes) add_node.run(n.id, n.kind, n.label, n.file ?? null)
  for (const e of edges) add_link.run(e.from, e.to, e.kind, e.label ?? null, null)
  const has_turn = db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE name = 'turn_fts'`).get()?.n
  let links = edges.length
  if (has_turn)
    for (const plan of nodes) {
      if (plan.kind !== 'plan' || !plan.file) continue
      const patterns = touch_patterns(plan.file)
      const rows = db
        .prepare(`SELECT session_id, session_file, max(ts) AS last, count(*) AS turns FROM turn
          WHERE rowid IN (SELECT rowid FROM turn_fts WHERE turn_fts MATCH ?)
          AND rowid > ? AND (${patterns.map(() => 'text LIKE ?').join(' OR ')}) GROUP BY session_id`)
        .all(touch_phrase(plan.file), after_rowid, ...patterns)
      for (const r of rows) {
        const from = session_itemid(root, String(r.session_file), String(r.session_id))
        const legacy = `session:${r.session_id}`
        if (from !== legacy) {
          db.prepare('DELETE FROM graph_link WHERE from_id = ?').run(legacy)
          db.prepare('DELETE FROM graph_node WHERE id = ?').run(legacy)
        }
        add_node.run(from, 'session', String(r.session_file), null)
        drop_links.run(from, plan.id)
        add_link.run(from, plan.id, 'touched', `${r.turns} turns`, String(r.last))
        links++
      }
    }
  return { nodes: nodes.length, links }
}

/**
 * The items one hop from a node, both directions.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} id
 * @returns {{ id: string; kind: string; label: string; rel: string; via: string; ts: string | null }[]}
 */
export const neighbours = (db, id) => {
  const rows =
    /** @type {{ id: string; kind: string; label: string; via: string; dir: string; ts: string | null }[]} */ (
      db
        .prepare(`SELECT n.id, n.kind, n.label, l.kind AS via, 'out' AS dir, l.ts
      FROM graph_link l JOIN graph_node n ON n.id = l.to_id WHERE l.from_id = ?
      UNION ALL
      SELECT n.id, n.kind, n.label, l.kind AS via, 'in' AS dir, l.ts
      FROM graph_link l JOIN graph_node n ON n.id = l.from_id WHERE l.to_id = ?`)
        .all(id, id)
    )
  return rows
    .map(r => ({
      id: r.id,
      kind: r.kind,
      label: r.label,
      rel: r.dir === 'out' ? r.via : `~${r.via}`,
      via: r.via,
      ts: r.ts ?? null
    }))
    .sort((a, b) => (b.ts ?? '').localeCompare(a.ts ?? ''))
}

/**
 * Every node whose id or label matches a path or title fragment. A hyphen and a
 * space are the same word break here, so `graph-memory` finds "Graph Memory".
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} text
 * @param {number} [limit]
 */
export const find_node = (db, text, limit = 5) => {
  const spaced = text.replaceAll('-', ' ')
  return db
    .prepare(`SELECT id, kind, label FROM graph_node
      WHERE id = ? OR label LIKE ? OR id LIKE ? OR label LIKE ? OR id LIKE ? LIMIT ?`)
    .all(text, `%${text}%`, `%${text}%`, `%${spaced}%`, `%${spaced}%`, limit)
}

/**
 * A plan and its open work, for "where were we".
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} plan
 */
export const plan_summary = (db, plan) => {
  const node = db.prepare('SELECT id, kind, label, file FROM graph_node WHERE id = ?').get(plan)
  const work = db
    .prepare(`SELECT n.id, n.kind, n.label FROM graph_link l JOIN graph_node n ON n.id = l.to_id
      WHERE l.from_id = ? AND l.kind = 'contains'`)
    .all(plan)
  const decisions = db
    .prepare(`SELECT n.id, n.label FROM graph_link l JOIN graph_node n ON n.id = l.to_id
      WHERE l.from_id = ? AND l.kind = 'decides'`)
    .all(plan)
  const sessions = db
    .prepare(`SELECT n.label AS file, l.ts, l.label AS turns FROM graph_link l JOIN graph_node n ON n.id = l.from_id
      WHERE l.to_id = ? AND l.kind = 'touched' ORDER BY l.ts DESC LIMIT 5`)
    .all(plan)
  return { node, work, decisions, sessions }
}

const FILE_PATH =
  /(?:^|[\s(`'"])((?:[\w.+-]+\/)+[\w.+-]+\.(?:js|mjs|cjs|ts|vue|css|json|md|rs|py|sh|yml|yaml))(?:[\s)`'",:]|$)/g
const CODE_SPAN = /`([^`\n]+)`/g

/**
 * The files a plan's text names.
 * @param {string} text
 * @returns {Set<string>}
 */
const named_files = text => {
  const out = new Set()
  for (const m of text.matchAll(FILE_PATH)) out.add(m[1].replace(/^\.\//, ''))
  return out
}

/**
 * The backticked names a plan uses: files, apps, itemids, skills.
 * @param {string} text
 * @returns {Set<string>}
 */
const named_terms = text => {
  const out = new Set()
  for (const m of text.matchAll(CODE_SPAN)) {
    const term = m[1].trim().toLowerCase()
    if (term.length >= 4 && term.length <= 60 && !/^\d+$/.test(term)) out.add(term)
  }
  return out
}

/**
 * Plan pairs worth a `related:` link, strongest first. The strongest signal is
 * a session that touched these two plans and no other: a session that names
 * many plans says nothing about any pair. A shared file counts 3, a shared
 * decision 2, a shared backticked name 1. Nothing is written: the person
 * accepts or rejects each pair.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} root
 * @returns {{ a: string; b: string; score: number; sessions: number; because: string[]; shared: { ts: string; text: string }[] }[]}
 */
export const suggest_links = (db, root) => {
  const plans = /** @type {{ id: string; kind: string; label: string; file: string }[]} */ (
    db.prepare("SELECT id, kind, label, file FROM graph_node WHERE kind = 'plan'").all()
  )
  const read = plans.map(plan => {
    const text = read_file_sync(join(root, plan.file), 'utf8')
    return {
      files: named_files(text),
      terms: named_terms(text),
      decisions: decisions(text).map(d =>
        d
          .toLowerCase()
          .replace(/[^a-z0-9 ]/g, '')
          .trim()
      )
    }
  })
  const sessions = plans.map(
    plan =>
      new Set(
        /** @type {Array<{ from_id: string }>} */ (
          db.prepare("SELECT from_id FROM graph_link WHERE to_id = ? AND kind = 'touched'").all(plan.id)
        ).map(r => r.from_id)
      )
  )
  const linked = new Set(
    /** @type {Array<{ from_id: string; to_id: string }>} */ (
      db.prepare("SELECT from_id, to_id FROM graph_link WHERE kind = 'related'").all()
    ).flatMap(e => [`${e.from_id}|${e.to_id}`, `${e.to_id}|${e.from_id}`])
  )
  const first_turn = db.prepare('SELECT ts, text FROM turn WHERE session_id = ? ORDER BY ts LIMIT 40')
  const plans_per_session = new Map(
    /** @type {Array<{ sid: string; n: number }>} */ (
      db
        .prepare(
          "SELECT from_id AS sid, count(DISTINCT to_id) AS n FROM graph_link WHERE kind = 'touched' GROUP BY from_id"
        )
        .all()
    ).map(r => [r.sid, r.n])
  )
  const opener = id =>
    /** @type {{ ts: string; text: string }[]} */ (first_turn.all(id.replace(/^session:/, '')))
      .filter(t => !t.text.trimStart().startsWith('<') && t.text.trim().length > 40)
      .slice(0, 2)
      .map(t => ({ ts: t.ts, text: t.text.replace(/\s+/g, ' ').trim().slice(0, 110) }))
  const pairs = []
  for (let i = 0; i < plans.length; i++)
    for (let j = i + 1; j < plans.length; j++) {
      const a = plans[i]
      const b = plans[j]
      if (linked.has(`${a.id}|${b.id}`)) continue
      const x = read[i]
      const y = read[j]
      const shared_sessions = [...sessions[i]].filter(id => sessions[j].has(id))
      const both_only = shared_sessions.filter(id => plans_per_session.get(id) === 2)
      const shared_files = [...x.files].filter(f => y.files.has(f))
      const shared_terms = [...x.terms].filter(t => y.terms.has(t))
      const same_decision = x.decisions.filter(d => d.length > 20 && y.decisions.includes(d))
      const score = both_only.length * 4 + shared_files.length * 3 + same_decision.length * 2 + shared_terms.length
      if (score < 3) continue
      pairs.push({
        a: a.label,
        b: b.label,
        score,
        sessions: both_only.length,
        shared: both_only.slice(0, 2).flatMap(opener),
        because: [
          ...(both_only.length
            ? [`${both_only.length} sessions touch only these two`]
            : shared_sessions.length
              ? [`${shared_sessions.length} shared, none alone`]
              : []),
          ...shared_files.slice(0, 3).map(f => `file ${f}`),
          ...shared_terms.slice(0, 4).map(t => `name ${t}`),
          ...same_decision.slice(0, 1).map(() => 'same decision')
        ]
      })
    }
  return pairs.sort((p, q) => q.sessions - p.sessions || q.score - p.score)
}

const DECISION_WORDS =
  /\b(instead|decided|we'll|we will|let's|lets|drop(ped)?|keep|chose|chosen|switch(ed)?|revert(ed)?|abandon|settle[ds]?|approve[ds]?)\b/i

/**
 * Turns in a plan's sessions that read like a decision but match no line the
 * plan records. A candidate, not a decision: the person confirms each one.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} plan
 * @param {{ limit?: number }} [options]
 * @returns {{ ts: string; session: string; text: string }[]}
 */
export const unwritten_decisions = (db, plan, { limit = 10 } = {}) => {
  const recorded = /** @type {Array<{ label: string }>} */ (
    db
      .prepare(
        "SELECT n.label AS label FROM graph_link l JOIN graph_node n ON n.id = l.to_id WHERE l.from_id = ? AND l.kind = 'decides'"
      )
      .all(plan)
  ).map(row =>
    row.label
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
  const rows = /** @type {Array<{ ts: string; text: string; file: string }>} */ (
    db
      .prepare(`SELECT t.ts, t.text, n.label AS file FROM turn t
        JOIN graph_link l ON (l.from_id = 'session:' || t.session_id OR l.from_id LIKE '%/sessions/' || t.session_id)
          AND l.kind = 'touched' AND l.to_id = ?
        JOIN graph_node n ON n.id = l.from_id
        ORDER BY t.ts DESC`)
      .all(plan)
  )
  const out = []
  for (const row of rows) {
    if (out.length >= limit) break
    const line = row.text.split('\n')[0].trim()
    if (line.length < 20 || line.length > 300 || !DECISION_WORDS.test(line)) continue
    if (/^(bash|old=|\||`|-|\d+\.)/.test(line)) continue
    const flat = line
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (recorded.some(label => label.length > 20 && flat.includes(label.slice(0, 40)))) continue
    out.push({ ts: row.ts, session: row.file, text: line })
  }
  return out
}
