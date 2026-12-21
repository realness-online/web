#!/usr/bin/env node

import { existsSync as exists_sync, readFileSync as read_file_sync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { plans_path, plans_ignore } from '../lib/harness-settings.js'
import { legend } from '../lib/palette.js'
import { plan_files } from '../lib/plan-files.js'
import { gate_lines } from '../lib/plan-gates.js'
import { render_mermaid } from '../lib/mermaid-render.js'

const ROOT = join(dirname(file_url_to_path(import.meta.url)), '../../..')
const plans_at = process.argv.indexOf('--plans')
const PLANS = plans_at > 0 ? process.argv[plans_at + 1] : join(ROOT, plans_path(ROOT))

const LEGEND = new Set(legend(ROOT))
const rendered = await render_mermaid('flowchart LR\n  a[a]')

const find = (text, re) => {
  const at = text.search(re)
  return at < 0 ? null : text.slice(0, at).split('\n').length
}

const STATE_CLASS = /class\s+[a-zA-Z0-9_,]+\s+(?:active|blocked|done)\b/
const STATE_SYMBOL = /[\u2713\u25d0\u2715\u25c6]/
const LEGEND_LINE = /^\*\*Legend:\*\*/m

/** Every mermaid fence, in order, as {line, body}. */
const fences = text => {
  const out = []
  const lines = text.split('\n')
  let open = null
  lines.forEach((line, i) => {
    if (line.startsWith('```mermaid')) open = { line: i + 1, body: [] }
    else if (open && line.startsWith('```')) {
      out.push({ ...open, body: open.body.join('\n') })
      open = null
    } else if (open) open.body.push(line)
  })
  return out
}

/** Node ids: the id before a [" ... "] or {{ ... }} shape, anywhere on a line. */
const node_ids = body => {
  const ids = []
  for (const line of body.split('\n')) {
    if (line.includes('classDef') || line.trim().startsWith('class ')) continue
    for (const m of line.matchAll(/(?:^|[\s>])([a-zA-Z][a-zA-Z0-9_-]*)\s*(?:\[|{{)/g)) ids.push(m[1])
  }
  return ids
}

const NODE_TABLE = /^\|\s*(Node|ID|id)\s*\|(?!.*\b(Severity|Finding|Phase)\b)/
const table_ids = text => {
  const ids = []
  const lines = text.split('\n')
  const start = lines.findIndex(l => NODE_TABLE.test(l))
  if (start < 0) return ids
  for (let i = start + 2; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trimStart().startsWith('|')) break
    const cell = line.split('|')[1]?.trim() ?? ''
    const id = cell.match(/^(?:~~|\*\*)([a-zA-Z][a-zA-Z0-9_-]*)(?:~~|\*\*)|^([a-zA-Z][a-zA-Z0-9_-]*)/)
    if (id) ids.push(id[1] ?? id[2])
  }
  return ids
}

/** Ids on `class a,b done` lines. */
const done_ids = body =>
  new Set([...body.matchAll(/^\s*class\s+([a-zA-Z0-9_,]+)\s+done\b/gm)].flatMap(m => m[1].split(',')))

/** Node table ids written struck through, `| ~~a1~~ ✓ |`. */
const struck_ids = text => {
  const lines = text.split('\n')
  const start = lines.findIndex(l => NODE_TABLE.test(l))
  const out = new Set()
  if (start < 0) return out
  for (const line of lines.slice(start + 2)) {
    if (!line.trimStart().startsWith('|')) break
    const id = /^~~([a-zA-Z][a-zA-Z0-9_-]*)~~/.exec(line.split('|')[1]?.trim() ?? '')
    if (id) out.add(id[1])
  }
  return out
}

const GRAPH_NODE = /([a-zA-Z][a-zA-Z0-9_-]*)\s*(\[+"?|\{\{"?|\(+"?)/
const GRAPH_ARROW = /\s*(?:-->|-\.->|==>|---)\s*(?:\|[^|]*\|\s*)?/

/** The first work graph: node ids with gate marks, and directed edges. */
const graph_of = body => {
  const nodes = new Map()
  const edges = []
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line || /^(flowchart|graph|classDef|class|%%|style|linkStyle)\b/.test(line)) continue
    for (const m of line.matchAll(new RegExp(GRAPH_NODE.source, 'g')))
      if (!nodes.has(m[1])) nodes.set(m[1], m[2].startsWith('{{') ? 'gate' : 'node')
    const parts = line.split(GRAPH_ARROW)
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const from = parts[i].trim().match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
      const to = parts[i + 1].trim().match(/^([a-zA-Z][a-zA-Z0-9_-]*)/)?.[1]
      if (from && to) edges.push({ from, to })
    }
  }
  const forward = new Map()
  const backward = new Map()
  for (const { from, to } of edges) {
    if (!forward.has(from)) forward.set(from, new Set())
    if (!backward.has(to)) backward.set(to, new Set())
    forward.get(from).add(to)
    backward.get(to).add(from)
  }
  return { nodes, forward, backward }
}

const reachable = (start, next) => {
  const out = new Set()
  const stack = [...(next.get(start) ?? [])]
  while (stack.length) {
    const at = stack.pop()
    if (out.has(at)) continue
    out.add(at)
    for (const more of next.get(at) ?? []) stack.push(more)
  }
  return out
}

/** Cells in a markdown table row, with escaped pipes kept inside their cell. */
const cell_count = line => line.trim().replace(/\\\|/g, '').replace(/^\|/, '').replace(/\|$/, '').split('|').length

const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** Divider rows whose cell count differs from the header above; such a table shows as raw text. */
const table_mismatches = lines => {
  const out = []
  let fenced = false
  lines.forEach((line, i) => {
    if (line.startsWith('```')) fenced = !fenced
    if (fenced || i === 0 || !DIVIDER.test(line)) return
    const header = lines[i - 1]
    if (!header.includes('|')) return
    const want = cell_count(header)
    const got = cell_count(line)
    if (want !== got) out.push({ line: i + 1, want, got })
  })
  return out
}

/** Decisions lines above this warn; the budget is about twenty. */
const DECISIONS_BUDGET = 30

/** Non-blank lines under `### Decisions`, less headings and `#### Confirm` checklists. */
const decisions_lines = lines => {
  const start = lines.findIndex(l => /^### Decisions\b/.test(l))
  if (start < 0) return 0
  let count = 0
  let confirm = false
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3} /.test(line)) break
    if (/^#### /.test(line)) confirm = /^#### Confirm\b/.test(line)
    else if (line.trim() && !confirm && !LEGEND_LINE.test(line)) count++
  }
  return count
}

const check = async (name, text) => {
  const problems = []
  const bad = (rule, detail) => problems.push({ rule, detail })
  const lines = text.split('\n')

  const first =
    lines[0] === '---' ? lines.slice(1).findIndex(l => l.startsWith('# ')) + 2 : lines[0].startsWith('# ') ? 1 : 0
  if (!first) bad('title first', `line 1 is "${lines[0].slice(0, 40)}"`)

  const graphs = fences(text)
  let marked = false
  if (!graphs.length) {
    bad('dag present', 'no mermaid fence')
  } else {
    const dag = graphs[0]
    const first_h2 = find(text, /^## /m)
    if (first_h2 !== null && dag.line > first_h2)
      bad('dag first', `first DAG at line ${dag.line}, before it a "## " heading at ${first_h2}`)

    const all = [...new Set(node_ids(graphs.map(g => g.body).join('\n')))]
    const table = table_ids(text)
    const missing = table.filter(id => !all.includes(id))
    if (table.length && missing.length) bad('node coverage', `in table, not in any DAG: ${missing.join(', ')}`)
    const done = done_ids(graphs.map(g => g.body).join('\n'))
    const struck = struck_ids(text)
    const plain = table.filter(id => done.has(id) && !struck.has(id))
    const undone = [...struck].filter(id => !done.has(id))
    if (plain.length) bad('done dims', `class done, row not struck as | ~~id~~ ✓ |: ${plain.join(', ')}`)
    if (undone.length) bad('done dims', `row struck, not in a class ... done line: ${undone.join(', ')}`)
  }

  if (graphs.length) {
    const work = graphs[0].body
    const graph = graph_of(work)
    const done = done_ids(graphs.map(g => g.body).join('\n'))
    const active = new Set(
      [
        ...graphs
          .map(g => g.body)
          .join('\n')
          .matchAll(/^\s*class\s+([a-zA-Z0-9_,-]+)\s+active\b/gm)
      ].flatMap(m => m[1].split(','))
    )
    for (const [id, kind] of graph.nodes) {
      if (kind !== 'gate') continue
      if (done.has(id)) {
        if (!new RegExp(`^\\s*- [^,\\n]+, ${id}:`, 'm').test(text))
          bad('gate approved warn', `${id} has no decision line; add one if you know when`)
        for (const before of reachable(id, graph.backward))
          if (!done.has(before)) bad('gate order', `gate ${id} is done before ${before}`)
      } else {
        for (const after of reachable(id, graph.forward)) {
          if (done.has(after)) bad('gate barrier', `${after} is done after pending gate ${id}`)
          else if (active.has(after)) bad('gate barrier', `${after} is active after pending gate ${id}`)
        }
      }
    }
  }

  const nodes_at = find(text, /^## Nodes\b/m)
  const notes_at = find(text, /^## Notes\b/m)
  if (nodes_at && notes_at && nodes_at > notes_at) bad('nodes then notes', '## Nodes after ## Notes')
  const summary_at = find(text, /^## Summary\b/m)
  if (summary_at && nodes_at && summary_at > nodes_at) bad('summary then nodes', '## Summary after ## Nodes')
  const others = lines
    .map((l, i) => (/^## /.test(l) ? { line: i + 1, text: l } : null))
    .filter(h => h && !/^## (Summary|Promote|Nodes|Syncs|Notes)\b/.test(h.text))
  if (others.length && nodes_at)
    bad('no other ## headings', `use ### or lower: ${others.map(h => `line ${h.line}: ${h.text}`).join('; ')}`)

  for (const g of graphs) {
    for (const line of g.body.split('\n')) {
      const t = line.trim()
      if (t.startsWith('classDef') && !LEGEND.has(t))
        bad('legend', `line ${g.line}, not a fixed classDef: ${t.slice(0, 50)}`)
    }
    if (STATE_CLASS.test(g.body) || STATE_SYMBOL.test(g.body)) marked = true
    const emoji = g.body.match(/\p{Emoji_Presentation}/u)
    if (emoji) bad('symbols', `line ${g.line}: ${emoji[0]} is a color emoji; write ✓ ◐ ✕ ◆`)
    const plain_bold = g.body.match(/"[^"`]*\*\*[^"]*"/)
    if (plain_bold)
      bad(
        'bold label',
        `fence at line ${g.line}: ${plain_bold[0].slice(0, 40)} shows its ** marks; wrap it as "\`...\`"`
      )
    const stray = g.body.replace(/[✓◐✕◆]/g, '')
    if (/[^\x00-\x7F]/.test(stray)) bad('ascii', `non-ASCII character in the fence at line ${g.line}`)
    if (rendered) {
      const { art } = await render_mermaid(g.body)
      if (!art) bad('render', `fence at line ${g.line}: the mermaid engine could not parse it`)
      else if (art.warnings.length) bad('render', `fence at line ${g.line}: ${art.warnings.join('; ').slice(0, 80)}`)
    }
  }

  for (const { gate, line, ok } of gate_lines(text))
    if (!ok)
      bad(
        'gate line',
        `line ${line}: write ${gate === 1 ? '"- Gate 1: approved"' : '"- Gate 2: held" or "- Gate 2: reshaped <ids>"'}`
      )

  const nodes_end = lines.findIndex((l, i) => i >= (nodes_at ?? Infinity) && /^## (Promote|Syncs|Notes)\b/.test(l))
  lines.slice(nodes_at ?? lines.length, nodes_end < 0 ? lines.length : nodes_end).forEach((line, i) => {
    if (/^\|\s*(node|id)\s*\|/i.test(line) && !/\|\s*done when\s*\|/i.test(line))
      bad('done when', `line ${nodes_at + i}: the node table needs a "Done when" column`)
  })

  for (const { line, want, got } of table_mismatches(lines))
    bad('table divider', `line ${line}: the header has ${want} cells, the divider row has ${got}`)

  const decisions = decisions_lines(lines)
  if (decisions > DECISIONS_BUDGET)
    bad('decisions budget warn', `Decisions: ${decisions} lines, budget about 20; self-prune them`)

  if (marked) {
    const at = find(text, LEGEND_LINE)
    const last = lines.findLastIndex(line => line.trim()) + 1
    const line = at ? lines[at - 1] : ''
    if (!at) bad('legend line', 'no "**Legend:**" line at the bottom of the plan')
    else if (at !== last) bad('legend line', `line ${at}; it goes last in the plan`)
    else if (/pruned/i.test(line)) bad('legend line', `line ${at} lists pruned items; git holds them`)
    else if (!['◐', '✕', '◆'].every(symbol => line.includes(symbol)))
      bad(
        'legend line',
        `line ${at} names ${['◐', '✕', '◆'].filter(symbol => !line.includes(symbol)).join(' ')} not at all`
      )
  }

  return problems
}

if (!exists_sync(PLANS)) {
  console.log(`no ${PLANS}/ - nothing to check`)
  process.exit(0)
}

const files = plan_files(PLANS, plans_ignore(ROOT)).map(({ file }) => file)
let failed = 0
for (const file of files) {
  const problems = await check(file, read_file_sync(join(PLANS, file), 'utf8'))
  const errors = problems.filter(p => !p.rule.includes('warn'))
  if (!problems.length) continue
  if (errors.length) failed++
  console.log(`${errors.length ? 'FAIL' : 'WARN'} ${file}`)
  for (const p of problems) console.log(`      ${p.rule}: ${p.detail}`)
}

console.log(`\n${files.length} plans, ${failed} failed`)
process.exit(process.argv.includes('--warn') ? 0 : failed ? 1 : 0)
