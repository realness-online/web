/**
 * m1: remember for chat, answered by the sync server from the person's own
 * synced sessions, vault notes, and plans. No VM or Mac is touched.
 */
import { posix } from 'node:path'
import { dag, decisions } from '#root/src/dashboard/graph-text.js'
import { plan_of } from '#root/src/dashboard/plans.js'
import { session_index } from '#root/src/sync/session-index.js'

const MINUTE_END = 16
const DAY_END = 10
const SNIPPET = 160
const LINE_MIN = 20
const LINE_MAX = 300
const LABEL_MIN = 20
const LABEL_HEAD = 40
const LIMIT = 10
const PARENT = -2
import { is_plan_path } from './vault-plans.js'
const DECISION_WORDS =
  /\b(instead|decided|we'll|we will|let's|lets|drop(ped)?|keep|chose|chosen|switch(ed)?|revert(ed)?|abandon|settle[ds]?|approve[ds]?)\b/i
const NOTE_BAD = /^\d+\./

const indexes = new WeakMap()
const index_for = (storage, owner) => {
  if (!indexes.has(storage)) indexes.set(storage, new Map())
  const by_owner = indexes.get(storage)
  if (!by_owner.has(owner))
    by_owner.set(owner, session_index({ storage, owner }))
  return by_owner.get(owner)
}

const front_matter = text => {
  const block = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  const itemid = block.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1]
  const related = []
  for (const match of block.matchAll(/-\s*title:\s*(.+)\n\s*href:\s*(.+)/g))
    related.push({ title: match[1].trim(), href: match[2].trim() })
  return { itemid, related }
}

const plans_from = entries =>
  entries
    .filter(entry => is_plan_path(entry.path))
    .map(entry => {
      const { itemid, related } = front_matter(entry.text)
      const graph = dag(entry.text)
      const slug = entry.path.endsWith('/index.md')
        ? entry.path.split('/').at(PARENT)
        : entry.path.split('/').at(-1).replace(/\.md$/, '')
      return {
        id: itemid ?? entry.path,
        path: entry.path,
        title: entry.text.match(/^# (.+)$/m)?.[1]?.trim() ?? slug,
        slug,
        file: `vault/${entry.path}`,
        related,
        nodes: graph.nodes,
        edges: graph.edges,
        decided: decisions(entry.text)
      }
    })

const patterns_of = plan =>
  plan.path.endsWith('/index.md')
    ? [`${plan.slug}/index.md`, `Projects/${plan.slug}/`]
    : [`${plan.slug}.md`]

const find_plan = (plans, id) => {
  const text = String(id ?? '').trim()
  if (!text) return null
  const lower = text.toLowerCase()
  const spaced = lower.replaceAll('-', ' ')
  const exact = plans.find(
    plan =>
      plan.id === text ||
      plan.path === text ||
      plan.file === text ||
      plan.title.toLowerCase() === lower
  )
  if (exact) return { plan: exact, node: null }
  for (const plan of plans) {
    const node = plan.nodes.find(
      candidate =>
        `${plan.id}#${candidate.id}` === text ||
        candidate.id === text ||
        candidate.label.toLowerCase().includes(lower)
    )
    if (node) return { plan, node }
  }
  const loose = plans.find(
    plan =>
      plan.id.toLowerCase().includes(lower) ||
      plan.title.toLowerCase().includes(lower) ||
      plan.title.toLowerCase().includes(spaced) ||
      plan.path.toLowerCase().includes(lower) ||
      plan.path.toLowerCase().includes(spaced)
  )
  return loose ? { plan: loose, node: null } : null
}

const resolve_related = (plan, href, plans) => {
  if (/^https?:/.test(href)) return { id: href, title: href }
  if (href.includes('#/+')) {
    const id = href.slice(href.indexOf('#') + 1)
    const target = plans.find(candidate => candidate.id === id)
    return { id, title: target?.title ?? id }
  }
  const full = posix.normalize(posix.join(posix.dirname(plan.path), href))
  const target = plans.find(
    candidate => candidate.path === full || candidate.file === href
  )
  return { id: target?.id ?? full, title: target?.title ?? href }
}

const format_results = (query, results) => {
  if (!results.length) return `No past sessions match "${query}".`
  const blocks = results.map((hit, i) => {
    const when = hit.ts.slice(0, MINUTE_END).replace('T', ' ')
    const project = hit.project.split('/').filter(Boolean).pop() ?? '?'
    const text = hit.text
      .replaceAll('**', '')
      .replace(/[`#>*_]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    const snippet =
      text.length > SNIPPET ? `${text.slice(0, SNIPPET - 1)}…` : text
    return `${i + 1}. ${when}  ${project}\n   ${snippet}\n   ${hit.session_file}`
  })
  const noun = results.length === 1 ? 'match' : 'matches'
  return `${results.length} ${noun} for "${query}"\n\n${blocks.join('\n\n')}`
}

const format_notes = notes =>
  notes.length
    ? `\n\nVault notes (read one with action note):\n${notes
        .map(
          note =>
            `- ${note.path}\n   ${note.text.replace(/\s+/g, ' ').slice(0, SNIPPET)}`
        )
        .join('\n')}`
    : ''

const note_path = path => {
  const clean = String(path ?? '')
    .replace(/^\/+/, '')
    .replace(/^vault\//, '')
  if (
    !clean.endsWith('.md') ||
    clean.split('/').includes('..') ||
    clean.split('/').some(part => part.startsWith('.'))
  )
    throw new Error('path must be a .md note inside the vault')
  return clean
}

const related_text = async (door, session, id) => {
  const plans = plans_from(await door.entries())
  const found = find_plan(plans, id)
  if (!found)
    return { text: `No plan or node matches "${id}".`, details: { id } }
  const { plan, node } = found
  const lines = [`${plan.title} (plan) ${plan.file}`.trim()]
  if (plan.nodes.length)
    lines.push(
      `\nWork:\n${plan.nodes
        .map(entry => `- ${entry.label} [${entry.id}]`)
        .join('\n')}`
    )
  if (plan.decided.length)
    lines.push(
      `\nDecisions:\n${plan.decided
        .map(entry => `- ${entry.replaceAll('`', '')}`)
        .join('\n')}`
    )
  const names = plan.related.map(entry => ({
    ...resolve_related(plan, entry.href, plans),
    title: entry.title || resolve_related(plan, entry.href, plans).title
  }))
  if (names.length)
    lines.push(
      `\nNames:\n${names.map(entry => `- ${entry.title} ${entry.id}`).join('\n')}`
    )
  const named_by = plans
    .filter(other => other.id !== plan.id)
    .filter(other =>
      other.related.some(
        entry => resolve_related(other, entry.href, plans).id === plan.id
      )
    )
  if (named_by.length)
    lines.push(
      `\nNamed by:\n${named_by
        .map(other => `- ${other.title} ${other.id}`)
        .join('\n')}`
    )
  const sessions = await session.touching(patterns_of(plan), 5)
  if (sessions.length)
    lines.push(
      `\nSessions that touched it (newest first):\n${sessions
        .map(entry => `- ${entry.file} ${entry.ts ?? ''}`)
        .join('\n')}`
    )
  return {
    text: lines.join('\n'),
    details: {
      id: node ? `${plan.id}#${node.id}` : plan.id,
      sessions: sessions.length
    }
  }
}

const WHERE_SESSIONS = 3
const WHERE_TURN = 400

/**
 * k4: walk the graph from a plan to the newest sessions that touched it, read
 * the last turns of the newest one, and name the plan's next step.
 */
const where_text = async ({ door, session, graphs, owner, id }) => {
  const entries = await door.entries()
  const found = find_plan(plans_from(entries), id)
  if (!found) return { text: `No plan matches "${id}".`, details: { id } }
  const { plan } = found
  const entry = entries.find(candidate => candidate.path === plan.path)
  const next = entry ? plan_of({ ...entry, changed: '' })?.next : null
  const owner_key = `people/${owner}`
  const { rows } = graphs
    ? await graphs.query(
        owner_key,
        'MATCH (s:N {kind: "session"})-[:TOUCHED]->(p:N {kind: "plan"}) RETURN s.file, s.ts, p.id'
      )
    : { rows: [] }
  const sessions = rows
    .filter(([file, ts, plan_id]) => file && ts && plan_id === plan.id)
    .map(([file, ts]) => ({
      file: String(file).replace(`${owner_key}/`, ''),
      ts: String(ts)
    }))
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, WHERE_SESSIONS)
  const [last] = sessions
  const turns = last ? await session.last_turns(last.file) : []
  const lines = [`${plan.title} (plan) ${plan.file}`]
  lines.push(
    last
      ? `\nLast session: ${last.file} ${last.ts}`
      : '\nNo session has touched this plan yet.'
  )
  if (turns.length)
    lines.push(
      `\nWhere it ended:\n${turns
        .map(
          turn =>
            `- ${turn.ts.slice(0, MINUTE_END)} ${turn.text.slice(0, WHERE_TURN).replace(/\s+/g, ' ')}`
        )
        .join('\n')}`
    )
  if (sessions.length > 1)
    lines.push(
      `\nEarlier sessions:\n${sessions
        .slice(1)
        .map(entry => `- ${entry.file} ${entry.ts}`)
        .join('\n')}`
    )
  lines.push(
    next
      ? `\nNext step: ${next.id} - ${next.goal}`
      : '\nNext step: every node is done.'
  )
  return {
    text: lines.join('\n'),
    details: {
      id: plan.id,
      session: last?.file ?? null,
      next: next?.id ?? null
    }
  }
}

const unwritten_text = async (door, session, id, limit) => {
  const plans = plans_from(await door.entries())
  const found = find_plan(plans, id)
  if (!found)
    return { text: `No plan matches "${id}".`, details: { id, count: 0 } }
  const { plan } = found
  const recorded = plan.decided.map(entry =>
    entry
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
  const rows = await session.decision_turns(
    patterns_of(plan),
    DECISION_WORDS,
    80
  )
  const candidates = []
  for (const row of rows) {
    if (candidates.length >= limit) break
    const line = row.text.split('\n')[0].trim()
    if (line.length < LINE_MIN || line.length > LINE_MAX) continue
    if (/^(bash|old=|\||`|-)/.test(line) || NOTE_BAD.test(line)) continue
    const flat = line
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (
      recorded.some(
        label =>
          label.length > LABEL_MIN && flat.includes(label.slice(0, LABEL_HEAD))
      )
    )
      continue
    candidates.push({ ts: row.ts, text: line, session: row.file })
  }
  const lines = candidates.length
    ? candidates.map(
        candidate =>
          `- ${candidate.ts.slice(0, DAY_END)} ${candidate.text}\n   ${candidate.session}`
      )
    : [
        'Nothing found: every decision-like turn already has a line in the plan.'
      ]
  return {
    text: `Unwritten decisions for ${plan.title}:\n${lines.join('\n')}`,
    details: { id: plan.id, count: candidates.length }
  }
}

/**
 * One remember request for a signed-in person.
 * @param {{ storage: object, owner: string, door: ReturnType<typeof import('./vault.js').vault_door>, params: Record<string, any>, graphs?: { query: (owner_key: string, cypher: string, params?: object) => Promise<{ rows: any[][] }> } | null }} options
 */
export const remember_answer = async ({
  storage,
  owner,
  door,
  params,
  graphs = null
}) => {
  const action = String(params.action ?? 'search')
  const session = index_for(storage, owner)
  if (action === 'note') {
    const path = note_path(params.path)
    const text = await door.note(path)
    if (text === null) return { text: 'Note not found.', details: { path } }
    return { text, details: { path } }
  }
  if (action === 'related') {
    const id = params.path ?? params.query?.trim()
    if (!id) throw new Error('path or query is required for action related')
    return related_text(door, session, id)
  }
  if (action === 'where') {
    const id = params.path ?? params.query?.trim()
    if (!id) throw new Error('path or query is required for action where')
    return where_text({ door, session, graphs, owner, id })
  }
  if (action === 'unwritten') {
    const id = params.path ?? params.query?.trim()
    if (!id) throw new Error('path or query is required for action unwritten')
    return unwritten_text(door, session, id, Number(params.limit ?? LIMIT))
  }
  if (action === 'stats') {
    const stats = await session.stats()
    return {
      text: `${owner} vault\n${stats.turns} turns, ${stats.sessions} sessions`,
      details: stats
    }
  }
  if (action === 'index') {
    const stats = await session.stats()
    return {
      text: `Indexed ${stats.turns} turn(s) from ${stats.sessions} session(s).`,
      details: stats
    }
  }
  const query = String(params.query ?? '').trim()
  if (!query) throw new Error('query is required for action search')
  const limit = Number(params.limit ?? LIMIT)
  const [results, notes] = await Promise.all([
    session.search(query, {
      project: params.project,
      since: params.since,
      limit,
      ...(params.exclude_session
        ? { exclude_session: params.exclude_session }
        : {})
    }),
    door.search(query, limit).catch(() => [])
  ])
  return {
    text: format_results(query, results) + format_notes(notes),
    details: {
      count: results.length,
      notes: notes.length,
      results,
      note_results: notes
    }
  }
}
