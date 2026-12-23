import { item_html, read_items } from '#root/lib/items.js'
import { split_frontmatter } from './frontmatter.js'

/**
 * k7: plans that belong together but do not link yet, ranked from the
 * per-vault graph by the sessions and notes they share.
 */

const NOTE_WEIGHT = 2
const LIMIT_DEFAULT = 3

/** @param {string} a @param {string} b */
const pair_key = (a, b) => (a < b ? `${a}\n${b}` : `${b}\n${a}`)

/**
 * @param {{ touched: any[][], related: any[][], titles: Map<string, string>, skipped?: Set<string>, limit?: number }} input
 *   touched: [session id, plan id] rows. related: [plan id, target id, target kind, target label] rows.
 * @returns {{ a: string, b: string, a_title: string, b_title: string, sessions: number, notes: string[], score: number }[]}
 */
export const rank_pairs = ({
  touched,
  related,
  titles,
  skipped = new Set(),
  limit = LIMIT_DEFAULT
}) => {
  const linked = new Set()
  const notes_of = new Map()
  for (const [plan, target, kind, label] of related)
    if (kind === 'plan') linked.add(pair_key(String(plan), String(target)))
    else if (kind === 'note' || kind === 'clipping') {
      const list = notes_of.get(String(target)) ?? {
        label: String(label ?? target),
        plans: new Set()
      }
      list.plans.add(String(plan))
      notes_of.set(String(target), list)
    }

  const plans_of = new Map()
  for (const [session, plan] of touched) {
    const set = plans_of.get(String(session)) ?? new Set()
    set.add(String(plan))
    plans_of.set(String(session), set)
  }
  const pairs = new Map()
  const pair = key =>
    pairs.get(key) ?? pairs.set(key, { sessions: 0, notes: [] }).get(key)
  const each_pair = (set, visit) => {
    const list = [...set].sort()
    for (let i = 0; i < list.length; i += 1)
      for (let j = i + 1; j < list.length; j += 1)
        visit(pair_key(list[i], list[j]))
  }
  for (const set of plans_of.values())
    each_pair(set, key => (pair(key).sessions += 1))
  for (const { label, plans } of notes_of.values())
    each_pair(plans, key => pair(key).notes.push(label))
  return [...pairs]
    .filter(
      ([key]) =>
        !linked.has(key) &&
        !skipped.has(key) &&
        key.split('\n').every(id => titles.has(id))
    )
    .map(([key, { sessions, notes }]) => {
      const [a, b] = key.split('\n')
      return {
        a,
        b,
        a_title: titles.get(a) ?? a,
        b_title: titles.get(b) ?? b,
        sessions,
        notes,
        score: sessions + NOTE_WEIGHT * notes.length
      }
    })
    .sort((x, y) => y.score - x.score || x.a.localeCompare(y.a))
    .slice(0, limit)
}

/** The key a skipped pair is remembered by. */
export { pair_key }

/** Where a person's skipped pairs are kept, vault-relative. */
const SKIPPED_PAGE = 'Projects/suggested-links.html'

const not_found = () =>
  Object.assign(new Error('Plan not found'), { status: 404 })

/** @param {string | null} page */
const skipped_of = page =>
  new Set(
    read_items(page ?? '', 'skipped').map(({ a, b }) =>
      pair_key(String(a), String(b))
    )
  )

const read_skipped_page = async (storage, owner) =>
  (
    await storage.get(`people/${owner}/vault/${SKIPPED_PAGE}`)
  )?.body.toString() ?? ''

const plan_rows = async (graphs, owner) =>
  (
    await graphs.query(
      `people/${owner}`,
      'MATCH (p:N {kind: "plan"}) RETURN p.id, p.label, p.file'
    )
  ).rows

/**
 * @param {{ graphs: { query: (owner_key: string, cypher: string) => Promise<{ rows: any[][] }> }, owner: string, skipped?: Set<string>, limit?: number }} options
 */
const suggest_links = async ({ graphs, owner, skipped, limit }) => {
  const owner_key = `people/${owner}`
  const [touched, related, plans] = await Promise.all([
    graphs.query(
      owner_key,
      'MATCH (s:N {kind: "session"})-[:TOUCHED]->(p:N {kind: "plan"}) RETURN s.id, p.id'
    ),
    graphs.query(
      owner_key,
      'MATCH (p:N {kind: "plan"})-[:RELATED]->(n:N) RETURN p.id, n.id, n.kind, n.label'
    ),
    plan_rows(graphs, owner)
  ])
  return rank_pairs({
    touched: touched.rows,
    related: related.rows,
    titles: new Map(plans.map(([id, label]) => [String(id), String(label)])),
    skipped,
    limit
  })
}

/**
 * The suggested pairs for one person, as microdata.
 * @param {{ storage: any, graphs: any, owner: string }} options
 */
export const person_suggestions = async ({ storage, graphs, owner }) => {
  const pairs = await suggest_links({
    graphs,
    owner,
    skipped: skipped_of(await read_skipped_page(storage, owner))
  })
  return pairs
    .map(pair =>
      item_html('suggestion', {
        a: pair.a,
        b: pair.b,
        a_title: pair.a_title,
        b_title: pair.b_title,
        sessions: String(pair.sessions),
        notes: pair.notes.join('\n')
      })
    )
    .join('')
}

/**
 * A plan's text with one more `related:` link, unless it already has it.
 * @param {string} text
 * @param {{ title: string, href: string }} link
 */
export const add_related = (text, { title, href }) => {
  const entry = `  - title: ${JSON.stringify(title)}\n    href: ${href}`
  const { front, body } = split_frontmatter(text)
  if (!/^---\r?\n/.test(text)) return `---\nrelated:\n${entry}\n---\n${text}`
  if (front.split('\n').some(line => line.trim() === `href: ${href}`))
    return text
  const lines = front.split('\n')
  const at = lines.findIndex(line => /^related:\s*$/.test(line))
  if (at === -1) lines.push('related:', entry)
  else {
    let end = at + 1
    while (end < lines.length && /^\s/.test(lines[end])) end += 1
    lines.splice(end, 0, entry)
  }
  return `---\n${lines.join('\n')}\n---\n${body}`
}

const pair_of = body => {
  const a = typeof body?.a === 'string' ? body.a : ''
  const b = typeof body?.b === 'string' ? body.b : ''
  if (!a || !b || a === b) throw not_found()
  return { a, b }
}

/**
 * Link two plans: each one's `related:` names the other.
 * @param {{ storage: any, graphs: any, owner: string, door: { changed: () => void }, body: unknown }} options
 */
export const person_link = async ({ storage, graphs, owner, door, body }) => {
  const { a, b } = pair_of(body)
  const plans = new Map(
    (await plan_rows(graphs, owner)).map(([id, label, file]) => [
      String(id),
      { title: String(label), file: String(file) }
    ])
  )
  const one = plans.get(a)
  const other = plans.get(b)
  const own = `people/${owner}/vault/`
  if (!one?.file.startsWith(own) || !other?.file.startsWith(own))
    throw not_found()
  await Promise.all(
    [
      [one, { title: other.title, href: b }],
      [other, { title: one.title, href: a }]
    ].map(async ([plan, link]) => {
      const page = await storage.get(plan.file)
      if (!page) throw not_found()
      const text = page.body.toString()
      const next = add_related(text, link)
      if (next !== text) await storage.put(plan.file, next)
    })
  )
  door.changed()
}

/**
 * Remember a pair the person skipped, so it is not suggested again.
 * @param {{ storage: any, owner: string, door: { changed: () => void }, body: unknown, now?: string }} options
 */
export const person_skip = async ({
  storage,
  owner,
  door,
  body,
  now = new Date().toISOString()
}) => {
  const { a, b } = pair_of(body)
  const page = await read_skipped_page(storage, owner)
  if (skipped_of(page).has(pair_key(a, b))) return
  const rows = [...read_items(page, 'skipped'), { a, b, skipped: now }]
  await storage.put(
    `people/${owner}/vault/${SKIPPED_PAGE}`,
    `<section itemscope itemtype="/SuggestedLinks" itemid="/${owner}/suggested-links">
${rows.map(row => item_html('skipped', row)).join('')}</section>
`
  )
  door.changed()
}
