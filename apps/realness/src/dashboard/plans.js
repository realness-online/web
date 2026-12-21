/**
 * Open and finished plans, read from the vault.
 */
import {
  existsSync as exists_sync,
  readdirSync as readdir_sync,
  readFileSync as read_file_sync,
  statSync as stat_sync
} from 'node:fs'
import { basename, join, relative } from 'node:path'
import {
  dag,
  decisions,
  plan_paths
} from '../../../../.pi/extensions/memory/graph.js'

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
 * Node rows from a plan's markdown table.
 * @param {string} text
 * @returns {{ id: string; goal: string; done: boolean; active: boolean }[]}
 */
const nodes = text => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => /^\|\s*(Node|ID)\s*\|/i.test(line))
  if (start < 0) return []
  const cells = line =>
    line
      .split('|')
      .slice(1, -1)
      .map(cell => cell.trim())
  const header = cells(lines[start]).map(cell => cell.toLowerCase())
  const id_at = Math.max(
    header.findIndex(cell => ['node', 'id'].includes(cell)),
    0
  )
  const goal_at = header.findIndex(
    cell => cell === 'goal' || cell === 'done when'
  )
  const table = []
  for (const line of lines.slice(start + 2)) {
    if (!line.trimStart().startsWith('|')) break
    const row = cells(line)
    const raw = row[id_at] ?? ''
    const id = raw.replace(/[~~*]/g, '').match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
    if (!id) continue
    table.push({
      id,
      goal: row[goal_at >= 0 ? goal_at : id_at] ?? '',
      done: /✓|~~/.test(raw),
      active: /◐/.test(raw)
    })
  }
  const done_ids = new Set(
    [...text.matchAll(/^\s*class\s+([a-zA-Z0-9_,]+)\s+done\b/gm)].flatMap(m =>
      m[1].split(',')
    )
  )
  for (const node of table) if (done_ids.has(node.id)) node.done = true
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
 * @param {string} file absolute
 * @param {string} root
 */
const read_plan = (file, root) => {
  const text = read_file_sync(file, 'utf8')
  const rows = nodes(text)
  const open = rows.filter(node => !node.done)
  if (!open.length) return null
  const next = open.find(node => node.active) ?? open[0]
  const itemid =
    text.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1] ??
    `/projects/${relative(root, file)}`
  const title = text.match(/^# (.+)$/m)?.[1] ?? relative(root, file)
  return {
    title,
    file: relative(root, file),
    itemid,
    search: { query: title, project: basename(root) },
    goal: plan_goal(text),
    next,
    decisions: decisions(text),
    questions: bullets(text, /^#{2,3}\s+Open questions\b/i),
    changed: stat_sync(file).mtime.toISOString(),
    nodes: { nodes: dag(text).nodes, total: rows.length, open: open.length }
  }
}

/** Open plans under a root, newest changed first. @param {string} root */
export const open_plans = root =>
  plan_paths(root)
    .flatMap(file => read_plan(file, root) ?? [])
    .sort(
      (a, b) =>
        b.changed.localeCompare(a.changed) || a.file.localeCompare(b.file)
    )

const ARCHIVE = 'vault/Archive/Projects'

const field = (text, name) =>
  text.match(new RegExp(`^${name}:\\s*"?([^"\\n]+)"?`, 'm'))?.[1]?.trim() ?? ''
const title = text => text.match(/^# (.+)$/m)?.[1]?.trim() ?? ''

/** Archived plans as `{ title, archived, source }`. */
export const finished_plans = root => {
  const folder = join(root, ARCHIVE)
  if (!exists_sync(folder)) return []
  return readdir_sync(folder)
    .filter(name => name.endsWith('.md'))
    .flatMap(name => {
      const text = read_file_sync(join(folder, name), 'utf8')
      const archived = field(text, 'archived')
      const name_title = title(text)
      if (!archived || !name_title) return []
      return [{ title: name_title, archived, source: `${ARCHIVE}/${name}` }]
    })
    .sort(
      (a, b) =>
        a.archived.localeCompare(b.archived) || a.title.localeCompare(b.title)
    )
}
