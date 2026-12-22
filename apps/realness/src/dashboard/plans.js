/**
 * Open and finished plans, read from the vault.
 */
import {
  existsSync as exists_sync,
  readdirSync as readdir_sync,
  readFileSync as read_file_sync,
  statSync as stat_sync
} from 'node:fs'
import { join, relative } from 'node:path'
import { dag, decisions, plan_paths } from '#root/src/dashboard/graph-text.js'
import { is_plan_path } from '#root/src/sync/vault-plans.js'

/**
 * Bullets under a heading, with wrapped lines joined.
 * @param {string} text
 * @param {RegExp} heading
 * @returns {string[]}
 */
const bullets = (text, heading) => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => heading.test(line))
  if (start < 0) return []
  const out = []
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line)) break
    const bullet = line.match(/^[-*]\s+(.+)$/)
    if (bullet) out.push(bullet[1].trim())
    else if (out.length && line.trim()) out[out.length - 1] += ` ${line.trim()}`
  }
  return out
    .map(item => item.replace(/\s+/g, ' '))
    .filter(item => !/^none yet\.?$/i.test(item))
}

/**
 * Node rows from every node table in a plan's markdown.
 * @param {string} text
 * @returns {{ id: string; goal: string; done: boolean; active: boolean }[]}
 */
const nodes = text => {
  const lines = text.split('\n')
  const cells = line =>
    line
      .split('|')
      .slice(1, -1)
      .map(cell => cell.trim())
  const table = []
  lines.forEach((line, start) => {
    if (!/^\|\s*(Node|ID)\s*\|/i.test(line)) return
    const header = cells(line).map(cell => cell.toLowerCase())
    const id_at = Math.max(
      header.findIndex(cell => ['node', 'id'].includes(cell)),
      0
    )
    const goal_at = header.findIndex(
      cell => cell === 'goal' || cell === 'done when'
    )
    for (const row_line of lines.slice(start + 2)) {
      if (!row_line.trimStart().startsWith('|')) break
      const row = cells(row_line)
      const raw = row[id_at] ?? ''
      const id = raw
        .replace(/[~~*]/g, '')
        .match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
      if (!id) continue
      table.push({
        id,
        goal: row[goal_at >= 0 ? goal_at : id_at] ?? '',
        done: /✓|~~/.test(raw),
        active: /◐/.test(raw)
      })
    }
  })
  const classed = name =>
    new Set(
      [
        ...text.matchAll(
          new RegExp(`^\\s*class\\s+([a-zA-Z0-9_,]+)\\s+${name}\\b`, 'gm')
        )
      ].flatMap(m => m[1].split(','))
    )
  const done_ids = classed('done')
  const active_ids = classed('active')
  for (const node of table) {
    if (done_ids.has(node.id)) node.done = true
    if (active_ids.has(node.id)) node.active = true
  }
  return table
}

/** @param {string} text */
const plan_goal = text => {
  const description = text
    .match(/^---\n[\s\S]*?^description:\s*(.+)$/m)?.[1]
    ?.trim()
  if (description) return description
  const changes = text.match(/\*\*What changes\.\*\*\s*(.+)/)?.[1]?.trim()
  return changes ?? ''
}

/**
 * One plan's page data, or null when every node is done.
 * @param {{ path: string, text: string, changed: string }} entry vault-relative path
 */
export const plan_of = ({ path, text, changed }) => {
  if (!is_plan_path(path)) return null
  const rows = nodes(text)
  const open = rows.filter(node => !node.done)
  if (!open.length) return null
  const graph = dag(text)
  const gate_ids = new Set(
    graph.nodes.filter(node => node.kind === 'gate').map(node => node.id)
  )
  const done_ids = new Set(rows.filter(node => node.done).map(node => node.id))
  const node_ids = new Set(rows.map(node => node.id))
  const before = new Map()
  for (const edge of graph.edges) {
    if (!before.has(edge.to)) before.set(edge.to, [])
    before.get(edge.to).push(edge.from)
  }
  const ancestors = id => {
    const out = new Set()
    const stack = [...(before.get(id) ?? [])]
    while (stack.length) {
      const at = stack.pop()
      if (out.has(at)) continue
      out.add(at)
      for (const more of before.get(at) ?? []) stack.push(more)
    }
    return out
  }
  const ready = node => {
    const wait = ancestors(node.id)
    if (gate_ids.has(node.id))
      return ![...wait].some(
        id => (node_ids.has(id) || gate_ids.has(id)) && !done_ids.has(id)
      )
    return ![...wait].some(id => gate_ids.has(id) && !done_ids.has(id))
  }
  const active = open.find(node => node.active && ready(node))
  const next = active ?? open.find(ready) ?? open[0]
  const file = `vault/${path}`
  const itemid =
    text.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1] ?? `/projects/${file}`
  const title = text.match(/^# (.+)$/m)?.[1] ?? file
  return {
    title,
    file,
    itemid,
    search: { query: title, project: '' },
    goal: plan_goal(text),
    next,
    decisions: decisions(text),
    questions: bullets(text, /^#{2,3}\s+Open questions\b/i),
    changed,
    nodes: { nodes: graph.nodes, total: rows.length, open: open.length }
  }
}

/** Open plans from note entries, newest changed first. @param {{ path: string, text: string, changed: string }[]} entries */
export const open_plans_from = entries =>
  entries
    .filter(entry => entry.path.startsWith('Projects/'))
    .flatMap(entry => plan_of(entry) ?? [])
    .sort(
      (a, b) =>
        b.changed.localeCompare(a.changed) || a.file.localeCompare(b.file)
    )

/** Open plans under a root, newest changed first. @param {string} root */
export const open_plans = root =>
  open_plans_from(
    plan_paths(root).map(file => ({
      path: relative(join(root, 'vault'), file).split('\\').join('/'),
      text: read_file_sync(file, 'utf8'),
      changed: stat_sync(file).mtime.toISOString()
    }))
  )

const field = (text, name) =>
  text.match(new RegExp(`^${name}:\\s*"?([^"\\n]+)"?`, 'm'))?.[1]?.trim() ?? ''
const title = text => text.match(/^# (.+)$/m)?.[1]?.trim() ?? ''

/** Archived plans as `{ title, archived, source }`. @param {{ path: string, text: string }[]} entries */
export const finished_plans_from = entries =>
  entries
    .filter(entry => /^Archive\/Projects\/[^/]+\.md$/.test(entry.path))
    .flatMap(entry => {
      const archived = field(entry.text, 'archived')
      const name_title = title(entry.text)
      if (!archived || !name_title) return []
      return [{ title: name_title, archived, source: `vault/${entry.path}` }]
    })
    .sort(
      (a, b) =>
        a.archived.localeCompare(b.archived) || a.title.localeCompare(b.title)
    )

/** Archived plans as `{ title, archived, source }`. */
export const finished_plans = root => {
  const folder = join(root, 'vault/Archive/Projects')
  if (!exists_sync(folder)) return []
  return finished_plans_from(
    readdir_sync(folder)
      .filter(name => name.endsWith('.md'))
      .map(name => ({
        path: `Archive/Projects/${name}`,
        text: read_file_sync(join(folder, name), 'utf8')
      }))
  )
}
