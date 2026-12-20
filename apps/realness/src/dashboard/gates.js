import {
  readFileSync as read_file_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { resolve } from 'node:path'
import { dag, plan_paths } from '../../../../.pi/extensions/memory/graph.js'

const escape = text =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const gate_ids = text => {
  const ids = new Set()
  for (const m of text.matchAll(/^\s*class\s+([a-zA-Z0-9_,]+)\s+gate\b/gm))
    for (const id of m[1].split(',')) ids.add(id)
  return ids
}

const rows_of = text => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => /^\|\s*(Node|ID|Id)\s*\|/i.test(line))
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
  const goal_at = header.findIndex(cell => cell === 'goal')
  const track_at = header.findIndex(cell => cell === 'track')
  const done_at = header.findIndex(
    cell => cell === 'done when' || cell === 'done'
  )
  const out = []
  for (const line of lines.slice(start + 2)) {
    if (!line.trimStart().startsWith('|')) break
    const row = cells(line)
    const raw = row[id_at] ?? ''
    const id = raw.replace(/[~~*]/g, '').match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
    if (!id) continue
    out.push({
      id,
      raw,
      done: /✓|~~/.test(raw),
      goal: row[goal_at >= 0 ? goal_at : id_at] ?? '',
      track: row[track_at] ?? '',
      done_when: row[done_at >= 0 ? done_at : id_at] ?? ''
    })
  }
  return out
}

export const pending_gates = root => {
  const gates = []
  for (const file of plan_paths(root)) {
    const text = read_file_sync(file, 'utf8')
    const ids = gate_ids(text)
    for (const row of rows_of(text)) {
      if (!ids.has(row.id) || row.done) continue
      const graph = dag(text)
      const label = id => graph.nodes.find(node => node.id === id)?.label ?? id
      const before = graph.edges
        .filter(edge => edge.to === row.id)
        .map(edge => label(edge.from))
      const after = graph.edges
        .filter(edge => edge.from === row.id)
        .map(edge => label(edge.to))
      gates.push({
        file,
        plan: text.match(/^# (.+)$/m)?.[1] ?? file,
        itemid: text.match(/^itemid:\s*"?([^"\n]+)"?/m)?.[1] ?? '',
        description:
          text.match(/^---\n[\s\S]*?^description:\s*(.+)$/m)?.[1]?.trim() ?? '',
        track: row.track,
        id: row.id,
        goal: row.goal,
        done_when: row.done_when,
        before,
        after
      })
    }
  }
  return gates.sort(
    (a, b) => a.plan.localeCompare(b.plan) || a.id.localeCompare(b.id)
  )
}

export const gates_html = (root, gates) =>
  `${gates
    .map(
      gate =>
        `<article itemscope itemtype="/Gate" data-file="${escape(gate.file)}" data-id="${escape(gate.id)}" data-itemid="${escape(gate.itemid)}" data-track="${escape(gate.track)}" data-before="${escape(gate.before.join(' | '))}" data-after="${escape(gate.after.join(' | '))}"><dl><dt>plan</dt><dd><span itemprop="name">${escape(gate.plan)}</span></dd><dt>plan goal</dt><dd><span itemprop="about">${escape(gate.description)}</span></dd><dt>id</dt><dd><span itemprop="alternateName">${escape(gate.id)}</span></dd><dt>goal</dt><dd><span itemprop="description">${escape(gate.goal)}</span></dd><dt>done when</dt><dd><span itemprop="text">${escape(gate.done_when)}</span></dd></dl></article>`
    )
    .join('\n')}`

const date_stamp = () => {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Mark one gate done in its plan and add a Decision line. */
export const approve_gate = (root, file, id) => {
  const path = resolve(root, file)
  const text = read_file_sync(path, 'utf8')
  const lines = text.split('\n')
  let changed = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trimStart().startsWith('|')) continue
    const cells = line.split('|')
    if (cells.length < 3) continue
    const raw = cells[1].trim().replace(/[~~*]/g, '')
    const found = raw.match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
    if (found !== id || /✓|~~/.test(cells[1])) continue
    cells[1] = ` ~~${id}~~ ✓ `
    lines[i] = cells.join('|')
    changed = true
    break
  }
  if (!changed)
    throw Object.assign(new Error('Gate not found'), { status: 404 })
  const decision = `- ${date_stamp()}, ${id}: Gate approved on the dashboard.`
  const kept = [...lines]
  const done_at = kept.findIndex(line => /^\s*class\s+.*\bdone\b/.test(line))
  if (done_at >= 0)
    kept[done_at] = kept[done_at].replace(
      /^(\s*class\s+)([a-zA-Z0-9_,]+)(\s+done;)/,
      `$1$2,${id}$3`
    )
  else kept.push(`  class ${id} done;`)

  const heading = kept.findIndex(line => /^#{2,3}\s+Decisions\b/i.test(line))
  if (heading >= 0) {
    let at = heading + 1
    while (at < kept.length && !kept[at].trim()) at++
    kept.splice(at, 0, decision)
  } else kept.push('', '### Decisions', '', decision)

  write_file_sync(path, kept.join('\n'))
  return decision
}

/** Undo an approval: row back to pending, class back to gate, decision removed. */
export const undo_gate = (root, file, id) => {
  const path = resolve(root, file)
  const text = read_file_sync(path, 'utf8')
  const lines = text.split('\n')
  let changed = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trimStart().startsWith('|')) continue
    const cells = line.split('|')
    if (cells.length < 3) continue
    if (!cells[1].includes(`~~${id}~~`)) continue
    cells[1] = ` ${id} `
    lines[i] = cells.join('|')
    changed = true
  }
  if (!changed)
    throw Object.assign(new Error('Gate not found'), { status: 404 })
  const kept = []
  for (const line of lines) {
    if (
      new RegExp(
        `^- \\d{4}-\\d{2}-\\d{2}, ${id}: Gate approved on the dashboard\\.$`
      ).test(line)
    )
      continue
    if (
      /^\s*class\s+/.test(line) &&
      new RegExp(`\\b${id}\\b`).test(line) &&
      /\bdone\b/.test(line)
    ) {
      const next = line
        .replace(new RegExp(`\\b${id},`), '')
        .replace(new RegExp(`,${id}\\b`), '')
      if (/class\s+done;/.test(next)) continue
      kept.push(next)
      continue
    }
    kept.push(line)
  }
  write_file_sync(path, kept.join('\n'))
}
