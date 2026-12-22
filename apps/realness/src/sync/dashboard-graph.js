/**
 * Graph links and session activity for one person's dashboard, read from the
 * per-vault Relate graph instead of scanning the vault's session pages.
 */

const vault_path = (owner, path) => {
  const prefix = `people/${owner}/`
  const text = String(path ?? '')
  return text.startsWith(prefix) ? text.slice(prefix.length) : text
}

const touched_sessions = (rows, owner) => {
  const touches = new Map()
  for (const [sid, ts, file] of rows) {
    if (!sid || !ts || !file) continue
    const session = String(sid)
    const key = vault_path(owner, file)
    const by_plan = touches.get(session) ?? new Map()
    const old = by_plan.get(key)
    if (!old || String(ts) > old) by_plan.set(key, String(ts))
    touches.set(session, by_plan)
  }
  return touches
}

const linked_notes = (rows, owner) => {
  const linked = new Map()
  for (const [plan_file, id, kind, label, file] of rows) {
    if (!/^(?:note|clipping)$/.test(String(kind))) continue
    const key = vault_path(owner, plan_file)
    const list = linked.get(key) ?? []
    if (!list.some(note => note.itemid === String(id)))
      list.push({
        itemid: String(id).startsWith('/') ? String(id) : '',
        kind: String(kind),
        title: String(label ?? ''),
        file: String(file ?? ''),
        source: ''
      })
    linked.set(key, list)
  }
  return linked
}

const source_urls = rows =>
  new Map(rows.map(([id, source]) => [String(id), String(source)]))

/**
 * @param {{ graphs?: { query: (owner_key: string, cypher: string, params?: object) => Promise<{ rows: any[][] }> } | null, owner: string, log?: (line: string) => void }} options
 * @returns {Promise<{ touches: Map<string, Map<string, string>>, linked: Map<string, any[]>, sources: Map<string, string> } | null>}
 */
export const graph_dashboard = async ({ graphs, owner, log = () => {} }) => {
  if (!graphs?.query) return null
  const owner_key = `people/${owner}`
  try {
    const touched = await graphs.query(
      owner_key,
      'MATCH (s:N {kind: "session"})-[:TOUCHED]->(p:N {kind: "plan"}) RETURN s.id, s.ts, p.file'
    )
    const linked = await graphs.query(
      owner_key,
      'MATCH (p:N {kind: "plan"})-[:RELATED]->(n:N) RETURN p.file, n.id, n.kind, n.label, n.file'
    )
    const sources = await graphs.query(
      owner_key,
      'MATCH (n:N)-[:SOURCED]->(s:N) RETURN n.id, s.id'
    )
    return {
      touches: touched_sessions(touched.rows, owner),
      linked: linked_notes(linked.rows, owner),
      sources: source_urls(sources.rows)
    }
  } catch (error) {
    log(`dashboard graph: ${error.message}`)
    return null
  }
}
