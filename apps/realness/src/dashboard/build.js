#!/usr/bin/env node
/**
 * Builds a read-only dashboard of open work: each open plan with its next
 * step, progress, and the vault notes that match it.
 *
 *     node apps/realness/src/dashboard/build.js --out <file>
 */
import {
  existsSync as exists_sync,
  readdirSync as readdir_sync,
  readFileSync as read_file_sync,
  statSync as stat_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { parse_sort_page } from '../sync/clipping.js'
import {
  finished_plans as archived_plans,
  finished_plans_from,
  open_plans_from
} from './plans.js'
import { PREVIEW_LINK } from '../files/preview-styles.js'
import { plan_activity } from './activity.js'
import { plan_groups } from '#root/lib/plan-groups.js'

export { plan_activity }

const STOP = new Set(
  'a an and are as at be by can do does for from has have how in into is it its more no not of on one or our so that the their them then there these this to up was we what when where which who why will with you your each every plan plans page pages note notes vault realness make makes made new use uses'.split(
    ' '
  )
)

const words = text =>
  String(text ?? '')
    .toLowerCase()
    .match(/[a-z][a-z0-9]{2,}/g)
    ?.filter(word => !STOP.has(word)) ?? []

const escape = text =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const field = (front, name) =>
  front.match(new RegExp(`^${name}:\\s*"?([^"\\n]+)"?`, 'm'))?.[1]?.trim() ?? ''

const note_kind = ({ tags, github, path }) => {
  if (/github-stars/.test(tags) || github) return 'star'
  if (path.startsWith('Clippings/')) return 'clipping'
  if (path.startsWith('Resources/Art/art-stuff/')) return 'poster'
  return 'note'
}

const walk = folder => {
  if (!exists_sync(folder)) return []
  const out = []
  for (const entry of readdir_sync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(folder, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.name.endsWith('.md')) out.push(full)
  }
  return out
}

/** Notes a person kept, from note entries. @param {{ path: string, text: string }[]} entries */
const kept_notes_from = entries =>
  entries
    .filter(
      entry =>
        entry.path.endsWith('.md') &&
        (entry.path.startsWith('Resources/') ||
          entry.path.startsWith('Clippings/'))
    )
    .map(({ path, text }) => {
      const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
      const title =
        text.match(/^# (.+)$/m)?.[1]?.trim() || basename(path, '.md')
      const github = field(front, 'github')
      const folder = path.split('/').slice(1, -1).join(' ')
      const tags = front.match(/tags:[\s\S]*?(?=\n\w|$)/)?.[0] ?? ''
      const kind = note_kind({ tags, github, path })
      return {
        title,
        path,
        kind,
        created: field(front, 'created'),
        itemid: field(front, 'itemid'),
        source:
          field(front, 'source') ||
          (github ? `https://github.com/${github}` : ''),
        terms: new Set(words(`${title} ${title} ${folder} ${tags}`))
      }
    })

/** @typedef {ReturnType<typeof finished>} Finished */

/** Finished archived plans with their itemids, newest first, from entries. @param {{ path: string, text: string }[]} entries */
export const finished_from = entries =>
  finished_plans_from(entries)
    .map(plan => {
      const text =
        entries.find(entry => `vault/${entry.path}` === plan.source)?.text ?? ''
      const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
      return { ...plan, itemid: field(front, 'itemid') }
    })
    .sort(
      (a, b) =>
        b.archived.localeCompare(a.archived) || a.title.localeCompare(b.title)
    )

/** Finished archived plans with their itemids, newest first. @param {string} root */
export const finished = root =>
  finished_from(
    archived_plans(root).map(plan => ({
      path: plan.source.replace(/^vault\//, ''),
      text: read_file_sync(join(root, plan.source), 'utf8')
    }))
  )

/** Clippings still waiting in Clippings/, with Jev's suggested folder when known. @param {{ path: string, text: string }[]} entries */
export const waiting_from = entries => {
  const sort_page = entries.find(
    entry => entry.path === 'Projects/graph-memory/clippings-sort.html'
  )
  const suggestions = sort_page ? parse_sort_page(sort_page.text) : new Map()
  const known = ({ folder }) =>
    folder &&
    entries.some(
      entry => entry.path === folder || entry.path.startsWith(`${folder}/`)
    )
  return kept_notes_from(entries)
    .filter(note => note.path.startsWith('Clippings/'))
    .map(note => {
      const suggestion = suggestions.get(note.path) ?? {
        folder: '',
        confidence: 0
      }
      return {
        ...note,
        folder: known(suggestion) ? suggestion.folder : '',
        confidence: known(suggestion) ? suggestion.confidence : 0
      }
    })
    .sort(
      (a, b) => b.confidence - a.confidence || a.title.localeCompare(b.title)
    )
}

/** Clippings still waiting in Clippings/, with Jev's suggested folder when known. @param {string} root */
export const waiting_clippings = root => {
  const page = join(root, 'vault/Projects/graph-memory/clippings-sort.html')
  const entries = [
    ...walk(join(root, 'vault/Resources')),
    ...walk(join(root, 'vault/Clippings'))
  ].map(file => ({
    path: relative(join(root, 'vault'), file).split('\\').join('/'),
    text: read_file_sync(file, 'utf8')
  }))
  if (exists_sync(page))
    entries.push({
      path: 'Projects/graph-memory/clippings-sort.html',
      text: read_file_sync(page, 'utf8')
    })
  const dirs = [{ path: 'Resources', text: '' }]
  const scan = folder => {
    for (const entry of readdir_sync(join(root, 'vault', folder), {
      withFileTypes: true
    })) {
      if (!entry.isDirectory()) continue
      const path = `${folder}/${entry.name}`
      dirs.push({ path, text: '' })
      scan(path)
    }
  }
  if (exists_sync(join(root, 'vault/Resources'))) scan('Resources')
  entries.push(...dirs)
  return waiting_from(entries)
}

/**
 * The kept notes that share the rarest words with a plan, best first.
 * @param {{ title: string, goal: string, next: { goal: string } }} plan
 * @param {ReturnType<typeof kept_notes_from>} notes
 * @param {Map<string, number>} weight
 * @param {{ limit?: number, min_score?: number }} [options] min_score suits a vault of thousands of notes
 */
export const matches = (
  plan,
  notes,
  weight,
  { limit = 3, min_score = MIN_SCORE } = {}
) => {
  const want = new Set(words(`${plan.title} ${plan.goal} ${plan.next.goal}`))
  return notes
    .map(note => {
      const shared = [...want].filter(word => note.terms.has(word))
      return {
        note,
        shared,
        score: shared.reduce((sum, word) => sum + (weight.get(word) ?? 0), 0)
      }
    })
    .filter(hit => hit.shared.length >= 2 && hit.score >= min_score)
    .sort(
      (a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title)
    )
    .slice(0, limit)
}

/** Rare words weigh more. @param {ReturnType<typeof kept_notes_from>} notes */
export const weights = notes => {
  const count = new Map()
  for (const note of notes)
    for (const word of note.terms) count.set(word, (count.get(word) ?? 0) + 1)
  return new Map(
    [...count].map(([word, n]) => [word, Math.log((notes.length + 1) / n)])
  )
}

const DAYS = 14
const DAY_MS = 86_400_000
const HOT_DAYS = 2
const WARM_DAYS = 7
const MIN_SCORE = 6
const BAR_STEP = 6
const BAR_HEIGHT = 20
const PERCENT = 100

const QUIET = {
  sessions: 0,
  week: 0,
  last: '',
  days: Array(DAYS).fill(0),
  together: []
}

/**
 * Notes each plan links to in the graph, by plan file.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export const plan_notes = db => {
  const rows =
    /** @type {{ plan_file: string, id: string, kind: string, label: string, file: string | null }[]} */ (
      db
        .prepare(
          `SELECT p.file AS plan_file, n.id, n.kind, n.label, n.file
      FROM graph_link l
      JOIN graph_node p ON p.id = l.from_id AND p.kind = 'plan'
      JOIN graph_node n ON n.id = l.to_id AND n.kind IN ('note', 'clipping')
      WHERE l.kind = 'related'`
        )
        .all()
    )
  const out = new Map()
  for (const row of rows) {
    if (!out.has(row.plan_file)) out.set(row.plan_file, [])
    out.get(row.plan_file).push({
      itemid: row.id.match(/^\//) ? row.id : '',
      kind: row.kind,
      title: row.label,
      file: row.file ?? '',
      source: ''
    })
  }
  return out
}

/**
 * Source URL of each note, from the graph's `sourced` links.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export const note_sources = db =>
  new Map(
    db
      .prepare(
        `SELECT n.id, s.id AS source FROM graph_link l
        JOIN graph_node n ON n.id = l.from_id
        JOIN graph_node s ON s.id = l.to_id AND s.kind = 'source'
        WHERE l.kind = 'sourced'`
      )
      .all()
      .map(row => [row.id, row.source])
  )

/**
 * Open plans, the plan worked on last first, from note entries.
 * @param {{ path: string, text: string, changed: string }[]} entries
 * @param {{ activity?: Map<string, any>, linked?: Map<string, any[]>, sources?: Map<string, string>, now?: string }} [options]
 */
export const dashboard_from = (
  entries,
  {
    activity = new Map(),
    linked = new Map(),
    sources = new Map(),
    now = new Date().toISOString()
  } = {}
) => {
  const notes = kept_notes_from(entries)
  const weight = weights(notes)
  const plans = open_plans_from(entries)
  const itemids = new Map(plans.map(plan => [plan.file, plan.itemid]))
  const sorted = plans
    .map(plan => {
      const worked = activity.get(plan.file) ?? QUIET
      return {
        ...plan,
        worked: {
          ...worked,
          together: worked.together.map(other => ({
            ...other,
            itemid: itemids.get(other.file) ?? ''
          }))
        },
        reading: matches(plan, notes, weight),
        links: (linked.get(plan.file) ?? []).map(note => ({
          ...note,
          source: sources.get(note.itemid) ?? note.source
        }))
      }
    })
    .sort(
      (a, b) =>
        b.worked.last.localeCompare(a.worked.last) ||
        b.changed.localeCompare(a.changed)
    )
  return plan_groups(sorted, plan => plan.file).map(({ plan, nested }) =>
    nested.length
      ? { ...plan, worked: merged(plan.worked, nested), nested }
      : plan
  )
}

/** A root plan's activity with its inner plans' sessions added in. */
const merged = (worked, nested) => ({
  ...worked,
  together: worked.together.filter(
    other => !nested.some(inner => inner.file === other.file)
  ),
  sessions: nested.reduce(
    (sum, inner) => sum + inner.worked.sessions,
    worked.sessions
  ),
  last: [worked.last, ...nested.map(inner => inner.worked.last)].sort().at(-1),
  days: worked.days.map((n, at) =>
    nested.reduce((sum, inner) => sum + (inner.worked.days[at] ?? 0), n)
  )
})

const disk_entries = root => {
  const files = [
    ...walk(join(root, 'vault/Projects')),
    ...walk(join(root, 'vault/Archive/Projects')),
    ...walk(join(root, 'vault/Resources')),
    ...walk(join(root, 'vault/Clippings'))
  ]
  const entries = files.map(file => ({
    path: relative(join(root, 'vault'), file).split('\\').join('/'),
    text: read_file_sync(file, 'utf8'),
    changed: stat_sync(file).mtime.toISOString()
  }))
  const sort_page = join(
    root,
    'vault/Projects/graph-memory/clippings-sort.html'
  )
  if (exists_sync(sort_page))
    entries.push({
      path: 'Projects/graph-memory/clippings-sort.html',
      text: read_file_sync(sort_page, 'utf8'),
      changed: stat_sync(sort_page).mtime.toISOString()
    })
  const dirs = []
  const scan = folder => {
    if (!exists_sync(join(root, 'vault', folder))) return
    for (const entry of readdir_sync(join(root, 'vault', folder), {
      withFileTypes: true
    })) {
      if (!entry.isDirectory()) continue
      const path = `${folder}/${entry.name}`
      dirs.push({ path, text: '', changed: '' })
      scan(path)
    }
  }
  scan('Resources')
  return [...entries, ...dirs]
}

/**
 * Open plans, the plan worked on last first.
 * @param {string} root
 * @param {{ db?: import('node:sqlite').DatabaseSync, now?: string }} [options]
 */
const dashboard = (root, { db, now = new Date().toISOString() } = {}) =>
  dashboard_from(disk_entries(root), {
    activity: db ? plan_activity(db, now) : new Map(),
    linked: db ? plan_notes(db) : new Map(),
    sources: db ? note_sources(db) : new Map(),
    now
  })

const host = url => {
  const name = URL.canParse(url)
    ? new URL(url).hostname.replace(/^www\./, '')
    : 'source'
  return name || 'source'
}

/** Sessions per day as bars; the tallest day fills the height. @param {number[]} days */
export const sparkline = days => {
  const top = Math.max(1, ...days)
  const bars = days
    .map((n, i) =>
      n
        ? `<rect x="${i * BAR_STEP}" y="${BAR_HEIGHT - Math.max(3, (n / top) * BAR_HEIGHT)}" width="4" height="${Math.max(3, (n / top) * BAR_HEIGHT)}" rx="1" />`
        : `<rect x="${i * BAR_STEP}" y="19" width="4" height="1" data-empty="" />`
    )
    .join('')
  const total = days.reduce((sum, n) => sum + n, 0)
  return `<svg viewBox="0 0 ${days.length * BAR_STEP - 2} ${BAR_HEIGHT}" role="img" aria-label="${count(total, 'session')} in ${days.length} days"><title>${count(total, 'session')} in ${days.length} days</title>${bars}</svg>`
}

/** One dot per node: done, next, then open. */
const steps = (total, open, next) =>
  `<ol aria-label="${total - open} of ${total} steps done">${[
    ...Array(total - open).fill('<li data-done=""></li>'),
    `<li data-next="" title="${escape(next.id)}"></li>`,
    ...Array(Math.max(0, open - 1)).fill('<li></li>')
  ].join('')}</ol>`

const heat = (worked, now) => {
  const days = worked.last
    ? (Date.parse(now) - Date.parse(worked.last)) / DAY_MS
    : Infinity
  if (days < HOT_DAYS) return 'hot'
  if (days < WARM_DAYS) return 'warm'
  return 'quiet'
}

const ago = (iso, now) => {
  if (!iso) return 'not yet'
  const days = Math.floor((Date.parse(now) - Date.parse(iso)) / DAY_MS)
  if (days < 1) return 'today'
  if (days < 2) return 'yesterday'
  return `${days} days ago`
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const worked = ({ together }) => {
  const with_html = together.length
    ? `<section aria-label="Plans worked on together">
    <h3>Worked on together</h3>
    <ul>${together
      .map(
        other =>
          `<li><a href="${other.itemid ? `/vault${escape(other.itemid)}` : escape(other.file)}" itemprop="isRelatedTo">${escape(other.title)}</a> <small>${count(other.shared, 'session')}</small></li>`
      )
      .join('')}</ul>
  </section>`
    : ''
  return with_html
}

const inner_plans = (nested = [], now) =>
  nested.length
    ? `<section aria-label="Inner plans">
    <h3>Inner plans</h3>
    <ul>${nested
      .map(
        inner =>
          `<li itemprop="hasPart" itemscope itemtype="https://schema.org/Plan" itemid="${escape(inner.itemid)}"><a href="/vault${escape(inner.itemid)}" itemprop="name">${escape(inner.title)}</a> <small>${escape(ago(inner.worked.last, now))}</small> <span itemprop="nextItem">${escape(inner.next.goal)}</span></li>`
      )
      .join('')}</ul>
  </section>`
    : ''

const kind_label = kind =>
  ({
    star: 'GitHub star',
    clipping: 'clipping',
    poster: 'poster',
    note: 'note'
  })[kind] ?? ''

const source_link = source => {
  if (!source) return ''
  if (URL.canParse(source))
    return ` <a itemprop="isBasedOn" href="${escape(source)}">${escape(host(source))}</a>`
  return ` <small itemprop="isBasedOn">${escape(source)}</small>`
}

const RECALL =
  '<footer><button type="button" data-action="discuss">Discuss</button> <button type="button" data-action="recall">Where was I?</button></footer>'

const DISCUSS =
  '<footer><button type="button" data-action="discuss">Discuss</button></footer>'

const waiting_card = waiting => {
  if (!waiting.length) return ''
  return `<article itemscope itemtype="https://schema.org/ItemList" data-kind="waiting">
  <header>
    <h2>Waiting for you</h2>
    <small>${count(waiting.length, 'clipping')} ${waiting.length === 1 ? 'needs' : 'need'} a folder</small>
  </header>
  <ul>${waiting
    .slice(0, 3)
    .map(
      clipping =>
        `<li itemprop="itemListElement">${clipping.itemid ? `<a href="/vault${escape(clipping.itemid)}" itemprop="name">${escape(clipping.title)}</a>` : `<span itemprop="name">${escape(clipping.title)}</span>`}${clipping.folder ? ` <small>${clipping.confidence ? `${Math.round(clipping.confidence * PERCENT)}% ` : ''}→ ${escape(clipping.folder)}</small>` : ''}</li>`
    )
    .join('')}</ul>
  <p><a href="/vault?dashboard&clippings=1" data-action="file-clippings">File clippings</a></p>
  ${waiting.length > 3 ? `<p data-more><small>and ${waiting.length - 3} more in Clippings</small></p>` : ''}
  ${DISCUSS}
</article>`
}

const finished_card = finished => {
  if (!finished.length) return ''
  return `<article itemscope itemtype="https://schema.org/ItemList" data-kind="finished">
  <header>
    <h2>Finished</h2>
    <small>${count(finished.length, 'project')} done</small>
  </header>
  <ul>${finished
    .map(
      plan =>
        `<li itemprop="itemListElement"><time itemprop="dateCreated" datetime="${escape(plan.archived)}">${escape(plan.archived)}</time> ${plan.itemid ? `<a href="/vault${escape(plan.itemid)}" itemprop="name">${escape(plan.title)}</a>` : `<span itemprop="name">${escape(plan.title)}</span>`}</li>`
    )
    .join('')}</ul>
  ${DISCUSS}
</article>`
}

/**
 * @param {ReturnType<typeof dashboard>} plans
 * @param {string} [now]
 * @param {{ finished?: Finished, waiting?: ReturnType<typeof waiting_clippings> }} [extras]
 */
export const render_dashboard = (
  plans,
  now = new Date().toISOString(),
  { finished = [], waiting = [] } = {}
) => {
  const card = plan => {
    const reading = plan.reading.length
      ? `<section aria-label="Notes">
    <h3>Your notes on this</h3>
    <ul>${plan.reading
      .map(
        ({ note }) =>
          `<li itemprop="citation" itemscope itemtype="https://schema.org/CreativeWork"${note.itemid ? ` itemid="${escape(note.itemid)}"` : ''}>${note.itemid ? `<a href="/vault${escape(note.itemid)}" itemprop="name">${escape(note.title)}</a>` : `<span itemprop="name">${escape(note.title)}</span>`}${note.kind && kind_label(note.kind) ? ` <small>${kind_label(note.kind)}</small>` : ''}${source_link(note.source)}</li>`
      )
      .join('')}</ul>
  </section>`
      : ''
    const links = plan.links?.length
      ? `<section aria-label="Linked notes">
    <h3>Linked notes</h3>
    <ul>${plan.links
      .map(
        note =>
          `<li itemprop="citation" itemscope itemtype="https://schema.org/CreativeWork"${note.itemid ? ` itemid="${escape(note.itemid)}"` : ''}>${note.itemid ? `<a href="/vault${escape(note.itemid)}" itemprop="name">${escape(note.title)}</a>` : `<span itemprop="name">${escape(note.title)}</span>`}${note.source ? source_link(note.source) : ''}</li>`
      )
      .join('')}</ul>
  </section>`
      : ''
    return `<article itemscope itemtype="https://schema.org/Plan" itemid="${escape(plan.itemid)}" data-heat="${heat(plan.worked, now)}">
  <header>
    <h2 itemprop="name"><a href="/vault${escape(plan.itemid)}">${escape(plan.title)}</a></h2>
    <time itemprop="dateModified" datetime="${escape(plan.worked.last || plan.changed)}">${escape(ago(plan.worked.last, now))}</time>
  </header>
  <figure>
    <div>
      ${steps(plan.nodes.total, plan.nodes.open, plan.next)}
      <small>${plan.nodes.total - plan.nodes.open} of ${plan.nodes.total} steps done</small>
    </div>
    <div>
      ${sparkline(plan.worked.days)}
      <small>${count(
        plan.worked.days.reduce((sum, n) => sum + n, 0),
        'session'
      )} in ${plan.worked.days.length} days</small>
    </div>
  </figure>
  <p itemprop="nextItem"><strong>Next</strong> ${escape(plan.next.goal)}</p>
  ${inner_plans(plan.nested, now)}
  ${worked(plan.worked)}
  ${links}
  ${reading}
  ${RECALL}
</article>`
  }
  return `<!doctype html>
<html lang="en" itemid="/+16282281824/pages/dashboard" itemscope itemtype="https://schema.org/WebPage">
<head>${PREVIEW_LINK}<meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Dashboard</title></head>
<body><main>
<h1 itemprop="headline">Dashboard</h1>
<section itemprop="articleBody">
${[waiting_card(waiting), finished_card(finished), ...plans.map(card)].filter(Boolean).join('\n')}
</section>
</main></body>
</html>
`
}

/**
 * The dashboard page for a vault root, built fresh.
 * @param {string} root
 * @param {string} [now]
 */
const build_dashboard = (root, now = new Date().toISOString()) => {
  const index = join(root, '.pi/agent/memory.db')
  const db = exists_sync(index)
    ? new DatabaseSync(index, { readOnly: true })
    : undefined
  const sources = db ? note_sources(db) : new Map()
  return render_dashboard(dashboard(root, { db, now }), now, {
    finished: finished(root),
    waiting: waiting_clippings(root).map(clipping => ({
      ...clipping,
      source: sources.get(clipping.itemid) ?? clipping.source
    }))
  })
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === file_url_to_path(import.meta.url)
) {
  const started = performance.now()
  const root = resolve(
    file_url_to_path(new URL('../../../../', import.meta.url))
  )
  const out_at = process.argv.indexOf('--out')
  const html = build_dashboard(root)
  if (out_at > 0) write_file_sync(resolve(process.argv[out_at + 1]), html)
  else process.stdout.write(html)
  process.stderr.write(
    `dashboard built in ${Math.round(performance.now() - started)} ms\n`
  )
}
