/**
 * Plan text readers shared by the dashboard builder: mermaid DAG, Decisions
 * bullets, and plan file paths. Kept in the app so sync inside the VM reads it.
 */
import { existsSync as exists_sync, readdirSync as readdir_sync } from 'node:fs'
import { join } from 'node:path'

const ARROW = /\s*(?:-->|-\.->|==>|---)\s*(?:\|([^|]*)\|\s*)?/
const NODE_ID = /^([a-zA-Z][a-zA-Z0-9_]*)/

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
      if (
        !line ||
        /^(flowchart|graph|classDef|class|%%|style|linkStyle)\b/.test(line)
      )
        continue
      for (const m of line.matchAll(
        /([a-zA-Z][a-zA-Z0-9_]*)\s*(\[+"?|\{\{"?|\(+"?)([^"\]})]*)/g
      ))
        if (!nodes.has(m[1]))
          nodes.set(m[1], {
            id: m[1],
            kind: m[2].startsWith('{{') ? 'gate' : 'node',
            label: m[3].trim()
          })
      const parts = line.split(ARROW)
      for (let i = 0; i + 2 < parts.length; i += 2) {
        const from = parts[i].trim().match(NODE_ID)?.[1]
        const to = parts[i + 2].trim().match(NODE_ID)?.[1]
        if (from && to)
          edges.push({
            from,
            to,
            ...(parts[i + 1] ? { label: parts[i + 1].trim() } : {})
          })
      }
    }
  return { nodes: [...nodes.values()], edges }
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
  return out.map(entry => entry.replace(/\s+/g, ' '))
}

const plan_folders = root => [
  join(root, 'vault/Projects'),
  ...(exists_sync(join(root, 'orgs')) ? readdir_sync(join(root, 'orgs')) : [])
    .filter(name => name.startsWith('+'))
    .map(name => join(root, 'orgs', name, 'Projects'))
    .filter(exists_sync)
]

/** Every plan file under a vault root and its orgs. @param {string} root */
export const plan_paths = root =>
  plan_folders(root)
    .filter(exists_sync)
    .flatMap(folder => {
      const walk = (dir, top = false) => {
        const out = []
        for (const entry of readdir_sync(dir, { withFileTypes: true }))
          if (entry.isFile() && top && entry.name.endsWith('.md'))
            out.push(join(dir, entry.name))
          else if (entry.isDirectory()) {
            const index = join(dir, entry.name, 'index.md')
            if (exists_sync(index))
              out.push(index, ...walk(join(dir, entry.name)))
          }

        return out
      }
      return walk(folder, true)
    })
    .filter((path, i, all) => all.indexOf(path) === i)
