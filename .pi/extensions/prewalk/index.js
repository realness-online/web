/**
 * Prewalk: the frontier model shapes and gates a plan, a cheap model works its nodes.
 *
 * Arms on the plan `/projects <name>` names, or else the first plan the session
 * edits, when it carries `- Gate 1: approved`. An edit to an approved plan takes
 * over from an edited plan that is unapproved, or idle while the edited one has an
 * active node; a named plan stays. Each
 * binding is announced. A read arms only an unbound session, and only on an
 * approved plan with an active node. A mistyped `/plan…` command still names its plan. The frontier works the plan's first node whole, so the pattern is set before
 * the cheap model takes over: once a node's spec passes, later nodes run cheap.
 * A session on the cheap model stays there, since a switch back rewrites the
 * whole cache. A failing spec, a cheap-model error, or a gate asks for
 * `/prewalk next`: a fresh session on the model the plan needs, told the old
 * session's id for `remember`. A failed node stays on the frontier model across
 * sessions until it finishes. Scott saying he is lost or confused brings the
 * frontier model back at once, mid-node. Each node entering and leaving
 * `active` through this session's own change, and each escalation, is a
 * `prewalk` entry in the session itself; later sessions read them from the
 * session pages in `vault/Sessions/`.
 *
 * /prewalk              - status
 * /prewalk next         - fresh session on the model the plan needs
 * /prewalk <target>     - cheap model as provider/id
 * /prewalk off | on     - stop or resume routing this session
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { bound_in_page, plan_entries } from '../../bin/lib/prewalk-entries.js'
import { plans_path } from '../../bin/lib/harness-settings.js'
import { approved, nodes_in } from '../../bin/lib/plan-gates.js'
import { product_import } from '../../bin/lib/product.js'
import { meter_of } from '../cap-meter/index.js'

const root = resolve(import.meta.dirname, '../../..')

/** How many of the newest session pages a bound plan's history is read from. */
export const PAGES = 300

/** Status key that names the bound plan, which the footer shows. */
export const PLAN_KEY = 'plan'

/** A plan's name from its path in the plans folder: `a/index.md` and `a.md` are both `a`. */
export const plan_name = path => path.replace(/\/index\.md$|\.md$/, '')

/**
 * The plans folders: the vault's, then each org's `Projects`.
 * @param {string} plans
 * @param {string} orgs
 */
export const plan_folders = (plans, orgs) => [
  plans,
  ...(existsSync(orgs) ? readdirSync(orgs) : [])
    .filter(entry => entry.startsWith('+'))
    .map(entry => join(orgs, entry, 'Projects'))
    .filter(existsSync)
]

/**
 * A plan file's path inside the plans folder that holds it.
 * @param {string[]} folders
 * @param {string} file
 */
export const plan_path = (folders, file) =>
  folders.map(folder => relative(folder, file)).find(path => !path.startsWith('..')) ?? file

export const DEFAULT_TARGET = 'openrouter/deepseek/deepseek-v4.1-flash-1214'

/** Mid-session switches one session may make: out to the cheap model, back once for a lost Scott. */
export const MAX_SWITCHES = 2

/**
 * Whether the plan asks a node for a spec or a test, read from its `done when`
 * cell. An unknown row asks for one, so a warning is never lost.
 * @param {string} text
 * @param {string} id
 */
export const asks_test = (text, id) => {
  const row = text.split('\n').find(line => new RegExp(`^\\|\\s*(?:~~)?(?:\\*\\*)?${id}\\b`).test(line))
  if (!row) return true
  return /\b(spec|test|fails|passes)\b/i.test(
    row
      .replace(/\|\s*$/, '')
      .split('|')
      .at(-1) ?? ''
  )
}
const RUNNER =
  /^(npx )?(node( [\w=-]+)* --test\b|node [^ ]+\.(spec|test)\.js\b|vitest\b|vp test\b|npm test\b|npm( --prefix [^ ]+)? run test\b)/

/** @param {string} command */
export const is_spec_run = command =>
  command
    .split(/;|&&|\|\||\|/)
    .map(part => part.trim())
    .some(part => RUNNER.test(part))

/**
 * The model a turn should run on: the frontier sets the pattern on a plan's
 * first node, then the cheap model takes the rest.
 * @param {{ on: boolean, approved: boolean, active: string[], escalated: Set<string>, proven?: boolean }} state
 * @returns {'cheap' | 'frontier'}
 */
export const route = ({ on, active, escalated, proven = false }) =>
  on && proven && active.length > 0 && !active.some(id => escalated.has(id)) ? 'cheap' : 'frontier'

const WEEK_MS = 7 * 86_400_000
const PACE_SLACK = 0.05

/**
 * Whether Claude's weekly meter trails the share of the week gone, so a
 * handoff to the cheap model waits and Claude keeps the next node.
 * @param {{ used: number, reset: number } | null} meter `used` 0 to 1, `reset` in Unix seconds
 * @param {number} now
 */
export const behind_pace = (meter, now) => {
  if (!meter || !Number.isFinite(meter.used) || !meter.reset) return false
  const gone = 1 - (meter.reset * 1000 - now) / WEEK_MS
  return meter.used < gone - PACE_SLACK
}

/** Scott asking for plain words, which brings the frontier model back mid-node. */
const LOST = new RegExp(
  [
    String.raw`\bi'?m lost\b`,
    String.raw`\bi am lost\b`,
    String.raw`\blost me\b`,
    String.raw`\bconfus`,
    String.raw`\bstruggl\w* to (understand|follow)\b`,
    String.raw`\bdon'?t understand\b`,
    String.raw`\bdo not understand\b`,
    String.raw`\bno sense\b`,
    String.raw`\btoo much detail\b`,
    String.raw`\bsimpler\b`,
    String.raw`\b(smarter|better|frontier|bigger) model\b`,
    String.raw`\bswitch (the )?(\w+ )?model\b`,
    String.raw`\b(use|swap to|switch to) (opus|sonnet|claude|gpt|gemini)`
  ].join('|'),
  'i'
)

/** Jev's probability above which a message reads as Scott upset; fit to `upset-labels.html` beside the project-performance plan. */
export const UPSET = 0.45

export const UPSET_QUESTION = {
  upset: {
    type: 'bool',
    instructions:
      'The latest message from Scott to his coding agent. Scott is dyslexic and terse; typos, blunt corrections, and short "no" or "wrong" are his normal calm voice. Is Scott upset: has he lost trust in what the agent is doing - shouting with many exclamation marks or caps, swearing at the situation, asking what is going on, or saying the agent wasted time or broke something?',
    criteria: {
      true: 'Upset: lost trust, alarmed, shouting, or the agent wasted his time',
      false: 'Calm: a request, a blunt correction, a bug report, or a question'
    }
  },
  stronger: {
    type: 'bool',
    instructions:
      'The latest message from Scott to his coding agent. Is Scott asking the agent to run on a different, stronger, or smarter model than the one it uses now - in any wording, such as naming a model, calling the agent dumb or cheap, or asking it to switch? A message about models as a topic of the work (a judge model, a model registry, training) is not a request to switch.',
    criteria: {
      true: 'Asks the agent itself to use a stronger or different model',
      false: 'Anything else, including work that mentions models'
    }
  }
}

/** Jev's probability above which Scott is asking for a stronger model; 15 of 16 labeled phrasings right at this cutoff. */
export const STRONGER = 0.5

/** How many earlier messages Jev reads for mood. */
export const EARLIER = 2

/**
 * Scott's own words: skill text and fenced code removed.
 * @param {unknown} prompt
 */
export const own_words = prompt =>
  String(prompt ?? '')
    .replace(/<skill [\s\S]*?<\/skill>/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .trim()

/**
 * Why Jev would bring the frontier model back - Scott upset, or Scott asking for a stronger model - or null.
 * @param {any} registry
 * @param {string} message
 * @param {string[]} earlier
 * @param {(text: string, level: string) => void} [notify]
 * @returns {Promise<string | null>}
 */
export const upset = async (registry, message, earlier = [], notify = () => {}) => {
  const jev = (await registry.getAvailableOfType?.('classifier'))?.find((/** @type {any} */ m) => /jev/.test(m.id))
  if (!jev) return null
  const result = await registry.classify(jev, { state: { earlier, message }, questions: UPSET_QUESTION }).catch(
    (/** @type {Error} */ error) =>
      (notify(`Prewalk: Jev failed: ${error.message}`, 'warning'), null)
  )
  if (result?.stopReason !== 'stop') return null
  if (result.answers.upset?.probability >= UPSET) return 'Scott is upset'
  if (result.answers.stronger?.probability >= STRONGER) return 'Scott asked for a stronger model'
  return null
}

/** @param {unknown} prompt */
export const lost = prompt => LOST.test(String(prompt ?? '').replace(/```[\s\S]*?```/g, ''))

/**
 * The plan file a tool path names, or null outside the plans folders.
 * @param {unknown} path
 * @param {string} cwd
 * @param {string | string[]} plans
 */
export const plan_of = (path, cwd, plans) => {
  if (typeof path !== 'string') return null
  const file = isAbsolute(path) ? path : resolve(cwd, path)
  const inside = [plans].flat().some(folder => !relative(folder, file).startsWith('..'))
  return file.endsWith('.md') && inside ? file : null
}

/**
 * The plan a `/projects <name>` prompt names: `<name>/index.md` or `<name>.md`
 * in a plans folder, else, when `<name>` is the only word, the one plan whose
 * name holds it.
 * @param {string | undefined} prompt
 * @param {string | string[]} plans
 */
export const plan_named = (prompt, plans) => {
  const match =
    /^(?:<skill name="projects"[\s\S]*?<\/skill>\n\n|\/(?:plan\w*|projects|skill:projects)\s+)(\S+)(.*)/s.exec(
      prompt ?? ''
    )
  if (!match) return null
  return find_plan(match[1].replace(/\.md$/, '').replace(/\/$/, ''), plans, !!match[2].trim())
}

const LOAD = /\bload\s+(?:up\s+)?(?:the\s+|my\s+|this\s+|that\s+)?(?:([\w -]+?)\s+)?(?:project|plan)\b/i

/**
 * Whether a person asks to load a project, as in "load the project" or "load
 * the blog plan". The name is the words before "project" or "plan", as a slug.
 * @param {string | undefined} text
 * @returns {{ name: string } | null}
 */
export const load_request = text => {
  if (/^\s*[/<]/.test(text ?? '')) return null
  const match = LOAD.exec(text ?? '')
  if (!match) return null
  return { name: (match[1] ?? '').trim().toLowerCase().replace(/\s+/g, '-') }
}

/**
 * The plan changed last in the folders.
 * @param {string[]} folders
 */
export const newest_plan = folders =>
  folders
    .filter(existsSync)
    .flatMap(folder => readdirSync(folder).map(entry => find_plan(entry, folder, true)))
    .filter(Boolean)
    .map(file => ({ file, at: statSync(file).mtimeMs }))
    .sort((a, b) => b.at - a.at)[0]?.file ?? null

/**
 * The plan a name points to: `<name>/index.md` or `<name>.md` in a folder,
 * else, unless `exact_only`, the one plan whose name holds `<name>`.
 * @param {string} name
 * @param {string | string[]} plans
 * @param {boolean} [exact_only]
 */
export const find_plan = (name, plans, exact_only = false) => {
  const folders = [plans].flat().filter(existsSync)
  const file_of = (folder, entry) =>
    [join(folder, entry, 'index.md'), join(folder, `${entry.replace(/\.md$/, '')}.md`)].find(existsSync)
  const exact = folders.map(folder => file_of(folder, name)).find(Boolean)
  if (exact || exact_only) return exact ?? null
  const found = folders.flatMap(folder =>
    readdirSync(folder)
      .filter(entry => entry.toLowerCase().includes(name.toLowerCase()))
      .map(entry => file_of(folder, entry))
      .filter(Boolean)
  )
  return found.length === 1 ? found[0] : null
}

/**
 * Folders that hold plans not in work: the vault's archive and its areas.
 * @param {string} plans
 */
export const parked_folders = plans => [join(dirname(plans), 'Archive', 'Projects'), join(dirname(plans), 'Areas')]

/**
 * Whether an edit to another plan takes prewalk over: the edited plan is
 * approved, and the bound one is not, or has no active node while it does.
 * @param {{ approved: boolean, active: string[] }} bound
 * @param {{ approved: boolean, active: string[] }} edited
 */
export const takes_over = (bound, edited) =>
  edited.approved && (!bound.approved || (!bound.active.length && edited.active.length > 0))

/**
 * What a session hears after compaction drops its plan from context.
 * @param {string} path - the plan path inside its plans folder
 * @param {{ approved: boolean, active: string[] }} state
 */
export const plan_reminder = (path, state) =>
  [
    `Prewalk: the context was compacted. You are working on the plan ${path}.`,
    state.active.length ? `Active nodes: ${state.active.join(', ')}.` : 'No node is active.',
    state.approved ? 'Gate 1 is approved.' : 'Gate 1 is not approved.',
    'Read the plan before you act.'
  ].join(' ')

/** @param {{ approved: boolean, active: string[] }} state */
const ready = state => state.approved && state.active.length > 0

/** @param {string} file */
const plan_state = file => {
  const text = readFileSync(file, 'utf8')
  return { approved: approved(text), active: nodes_in(text, 'active') }
}

/** The session id a session file name ends with: `<time>_<id>.html.gz`. */
export const session_id_of = (/** @type {string} */ file) => basename(file).replace(/\..*$/, '').split('_').at(-1)

/** @param {{ provider: string, id: string } | undefined} model */
const name_of = model => (model ? `${model.provider}/${model.id}` : '')

/**
 * @param {ExtensionAPI} pi
 * @param {{ plans?: string, orgs?: string, sessions?: string }} [where]
 */
export default (
  pi,
  { plans = join(root, plans_path(root)), orgs = join(root, 'orgs'), sessions = join(root, 'vault/Sessions') } = {}
) => {
  const folders = () => plan_folders(plans, orgs)
  /** The bound plan's name, as its `bind` entries name it. */
  const plan_key = () => (plan ? plan_name(plan_path([...folders(), ...parked_folders(plans)], plan)) : '')
  /** @type {import('../../bin/lib/prewalk-entries.js').Entry[]} */
  let past = []
  /** @type {Promise<void>} */
  let history = Promise.resolve()
  let on = true
  let target = DEFAULT_TARGET
  /** @type {any} */
  let frontier = null
  /** @type {{ used: number, reset: number } | null} */
  let meter = null
  /** @type {string | null} */
  let plan = null
  /** True when `/projects` named the plan, which no edit takes over. */
  let named = false
  /** True after a `/projects` prompt whose words named no plan; the next plan read binds. */
  let seeking = false
  let state = { approved: false, active: /** @type {string[]} */ ([]) }
  const escalated = new Set()
  /** @type {Map<string, string>} */
  const errors = new Map()
  const failed = new Set()
  /** @type {Map<string, Set<string>>} */
  const models = new Map()
  const verified = new Set()
  /** Plans whose sessions hold a node spec that passed; the frontier keeps a plan's work until then. */
  const proven = new Set()
  /** True while prewalk itself put this session on the cheap model. */
  let routed = false
  /** Mid-session switches made, each one a full cache rewrite at 1.25x. */
  let switches = 0
  /** @type {string[]} */
  let said = []
  let nudge = 'none'
  /** True from a compaction until the next run hears the plan again. */
  let compacted = false
  /** Plans already told they lack a Gate 1 approval, once each. */
  const asked = new Set()
  /** Reasons this session already asked for `/prewalk next`. */
  const told = new Set()

  /** @param {any} ctx */
  const session_of = ctx => ctx?.sessionManager?.getSessionId?.() ?? ''

  /**
   * @param {any} ctx
   * @param {string} node
   * @param {string} reason
   * @param {string} model
   */
  const record = (ctx, node, reason, model) => append(ctx, 'escalation', { node, reason, model })

  /**
   * @param {any} ctx
   * @param {'bind' | 'start' | 'escalation' | 'outcome' | 'handoff'} kind
   * @param {Record<string, string>} fields
   */
  const append = (ctx, kind, fields) =>
    pi.appendEntry('prewalk', { kind, ...fields, plan: plan_key(), at: new Date().toISOString() })

  /**
   * Read the bound plan's entries from earlier sessions without blocking, then
   * keep its open escalations on the frontier model.
   */
  const load_history = () => {
    const key = plan_key()
    history = plan_entries(sessions, key, PAGES).then(entries => {
      if (key !== plan_key()) return
      past = entries
      for (const id of open_escalations().filter(id => state.active.includes(id))) escalated.add(id)
    })
  }

  /**
   * The frontier model this session or an earlier one handed off from, read from the bound plan's last handoff.
   * @param {any} ctx
   */
  const frontier_of = ctx => {
    if (frontier) return frontier
    const last = past.filter(item => item.kind === 'handoff').at(-1)
    if (!last?.frontier) return null
    const [provider, ...rest] = String(last.frontier).split('/')
    return ctx.modelRegistry.find(provider, rest.join('/')) ?? null
  }

  /** Whether this plan's sessions already hold a passing spec, so a later session keeps its nodes cheap. */
  const proven_plan = () => {
    const key = plan_key()
    if (proven.has(key)) return true
    if (!past.some(item => item.kind === 'outcome' && item.spec === 'passed')) return false
    proven.add(key)
    return true
  }

  /** Active nodes of the bound plan whose last entry is a spec failure or model error. */
  const open_escalations = () => {
    const items = past
      .filter(item => item.kind === 'escalation' || item.kind === 'outcome')
      .map(item => ({ ...item, open: item.kind === 'escalation' && /^(spec failed|model error)/.test(item.reason) }))
    const open = new Set()
    for (const item of items) item.open ? open.add(item.node) : open.delete(item.node)
    return [...open]
  }

  /**
   * @param {any} ctx
   * @param {boolean} own - this session made the change, so it logs the nodes it moved
   */
  const read_plan = (ctx, own) => {
    if (plan && !existsSync(plan)) {
      const moved = find_plan(basename(plan_name(plan)), [...folders(), ...parked_folders(plans)])
      if (!moved) return
      plan = moved
      ctx.ui.setStatus(PLAN_KEY, plan_name(plan_path(folders(), moved)))
    }
    if (!plan) return
    const text = readFileSync(plan, 'utf8')
    const active = nodes_in(text, 'active')
    const blocked = nodes_in(text, 'blocked')
    if (!own) {
      if (active.length) nudge = 'none'
      state = { approved: approved(text), active }
      return
    }
    for (const id of active.filter(id => !state.active.includes(id)))
      append(ctx, 'start', { node: id, model: name_of(ctx.model) })
    for (const id of state.active.filter(id => !active.includes(id))) {
      if (!blocked.includes(id) && !verified.has(id) && asks_test(text, id)) {
        record(ctx, id, 'finished without a passing spec', name_of(ctx.model))
        ctx.ui.notify(`Prewalk: ${id} finished without a passing spec`, 'warning')
      }
      if (verified.has(id)) proven.add(plan_key())
      append(ctx, 'outcome', {
        node: id,
        status: blocked.includes(id) ? 'blocked' : 'done',
        models: [...(models.get(id) ?? [])].join(', '),
        spec: verified.has(id) ? 'passed' : failed.has(id) ? 'failed' : 'none',
        escalated: escalated.has(id) ? 'yes' : 'no'
      })
      escalated.delete(id)
      verified.delete(id)
      failed.delete(id)
      errors.delete(id)
      models.delete(id)
    }
    if (active.length) nudge = 'none'
    state = { approved: approved(text), active }
  }

  /**
   * @param {string} file
   * @param {any} ctx
   */
  const bind = (file, ctx, own = false) => {
    const moved = file !== plan
    if (moved) state = { approved: false, active: [] }
    plan = file
    ctx.ui.setStatus(PLAN_KEY, plan_name(plan_path([...folders(), ...parked_folders(plans)], file)))
    read_plan(ctx, own)
    if (moved) past = []
    if (moved) load_history()
    if (moved) append(ctx, 'bind', { node: plan_key() })
    if (moved)
      ctx.ui.notify(
        `Prewalk: bound to ${plan_path(folders(), file)}${state.approved ? ' (Gate 1 approved)' : ', no Gate 1 line; a passing node approves it'}`,
        'info'
      )
  }

  pi.on('before_agent_start', async (event, ctx) => {
    const file = plan_named(event.prompt, folders()) ?? plan_named(event.prompt, parked_folders(plans))
    if (file) {
      named = true
      bind(file, ctx)
    }
    await history
    seeking = !file && /^<skill name="projects"/.test(event.prompt ?? '')
    const words = own_words(event.prompt)
    const earlier = said
    said = [...said, words].filter(Boolean).slice(-EARLIER)
    const cheap = on && name_of(ctx.model) === target && frontier_of(ctx)
    const why = !cheap
      ? null
      : lost(event.prompt)
        ? 'Scott is lost'
        : words && state.active.length > 0
          ? await upset(ctx.modelRegistry, words, earlier, ctx.ui.notify)
          : null
    const back = why && cheap
    const remind = compacted && plan ? (read_plan(ctx, false), plan_reminder(plan_path(folders(), plan), state)) : null
    compacted = false
    if (back) {
      for (const id of state.active.filter(id => !escalated.has(id))) {
        escalated.add(id)
        record(ctx, id, why, name_of(ctx.model))
      }
      if (switches < MAX_SWITCHES && (await pi.setModel(back))) {
        switches++
        routed = false
        ctx.ui.notify(`Prewalk: back to ${name_of(back)}: ${why}`, 'info')
        return {
          message: {
            customType: 'prewalk',
            display: false,
            content: [
              remind,
              'Prewalk: Scott is frustrated or lost. You are back on the frontier model. Act on his message now: do the work or write the summary yourself, in plain short words. Do not ask him to type a command.'
            ]
              .filter(Boolean)
              .join('\n\n')
          }
        }
      }
    }
    if (remind) return { message: { customType: 'prewalk', display: false, content: remind } }
  })

  pi.on('input', (event, ctx) => {
    const text = event.text ?? ''
    const file = plan_named(text, folders()) ?? plan_named(text, parked_folders(plans))
    if (file) {
      named = true
      bind(file, ctx)
      return
    }
    const load = load_request(text)
    if (!load) return
    const active = plan && existsSync(plan) && plan_of(plan, root, folders()) ? plan : null
    const target = (load.name && find_plan(load.name, folders())) || active || newest_plan(folders())
    if (!target) return
    named = true
    bind(target, ctx)
    return { action: 'transform', text: `/skill:projects ${basename(plan_name(target))}` }
  })

  pi.on('session_compact', () => {
    compacted = true
  })

  pi.on('after_provider_response', event => {
    meter = meter_of(event.headers) ?? meter
  })

  pi.on('tool_result', (event, ctx) => {
    if (!on) return
    const file =
      ['read', 'edit', 'write'].includes(event.toolName) &&
      plan_of(event.input?.path, ctx.cwd, plan ? [...folders(), plan] : folders())
    if (file) {
      if (file === plan) read_plan(ctx, event.toolName !== 'read')
      else if (seeking && event.toolName === 'read') {
        seeking = false
        named = true
        bind(file, ctx)
      } else if (!plan && event.toolName === 'read' && ready(plan_state(file))) bind(file, ctx)
      else if (event.toolName !== 'read' && (!plan || (!named && takes_over(state, plan_state(file)))))
        bind(file, ctx, true)
      return
    }
    const working = ['edit', 'write'].includes(event.toolName) && plan && !state.active.length
    if (working && nudge === 'none') nudge = 'due'
    if (event.toolName !== 'bash') return
    const command = String(event.input?.command ?? '')
    if (!state.active.length || !is_spec_run(command))
      return read_plan(ctx, Boolean(plan) && command.includes(plan_name(plan_path(folders(), plan ?? ''))))
    for (const id of state.active) {
      if (!event.isError) {
        verified.add(id)
        failed.delete(id)
      } else failed.add(id)
      if (event.isError && !escalated.has(id)) {
        verified.delete(id)
        escalated.add(id)
        record(ctx, id, 'spec failed', name_of(ctx.model))
      }
    }
  })

  pi.on('turn_end', async (event, ctx) => {
    await history
    const current = name_of(ctx.model)
    for (const id of state.active) models.set(id, (models.get(id) ?? new Set()).add(current))
    if (on && routed && current === target && event.message?.stopReason === 'error') {
      const error = event.message.errorMessage || 'unknown error'
      for (const id of state.active.filter(id => !escalated.has(id))) {
        escalated.add(id)
        errors.set(id, error)
        record(ctx, id, `model error: ${error}`, current)
      }
    }
    const want = route({ on, ...state, escalated, proven: proven_plan() })
    if (on && plan && !state.approved && state.active.length && !proven_plan() && !asked.has(plan)) {
      asked.add(plan)
      return {
        entries: [
          ...event.entries,
          {
            type: 'custom_message',
            customType: 'prewalk',
            display: false,
            content: `Prewalk: ${relative(root, plan)} has active work and no Gate 1 approval. Stop, show the person the plan, and ask them to approve it. When they agree, add \`- Gate 1: approved\` under Decisions before the next change.`
          }
        ]
      }
    }
    if (nudge === 'due' && want === 'frontier') {
      nudge = 'sent'
      return {
        entries: [
          ...event.entries,
          {
            type: 'custom_message',
            customType: 'prewalk',
            display: false,
            content: `Prewalk: you are changing files for ${relative(root, plan ?? '')} with no active node. If this is node work, mark the node \`active\` in the plan now, before the next change.`
          }
        ]
      }
    }
    if (want === 'cheap' && current !== target && !behind_pace(meter, Date.now())) {
      const [provider, ...rest] = target.split('/')
      const model = ctx.modelRegistry.find(provider, rest.join('/'))
      if (!model) {
        ctx.ui.notify(`Prewalk: model "${target}" not found; routing off`, 'error')
        on = false
        return
      }
      if (switches >= MAX_SWITCHES) return
      frontier = ctx.model
      if (!(await pi.setModel(model))) return
      switches++
      routed = true
      append(ctx, 'handoff', { node: state.active.join('-'), frontier: name_of(frontier) })
      ctx.ui.notify(`Prewalk: ${state.active.join(', ')} on ${target}`, 'info')
      return {
        entries: [
          ...event.entries,
          {
            type: 'custom_message',
            customType: 'prewalk',
            display: false,
            content:
              `Prewalk: you now work node ${state.active.join(', ')} of ${relative(root, plan ?? '')} on a cheaper model. ` +
              "After each change, run the node's own spec. If it fails, stop and report the failure; never loosen the test. " +
              'Mark the node done only after its spec passes.'
          }
        ]
      }
    }
    if (want === 'frontier' && routed && current === target) {
      const failed = state.active.filter(id => escalated.has(id))
      const reason = failed.length ? failed.join(', ') : 'gate'
      if (told.has(reason)) return
      told.add(reason)
      ctx.ui.notify(
        `Prewalk: ${failed.length ? `${reason} needs` : 'the gate needs'} ${name_of(frontier)}; type /prewalk next for a fresh session`,
        'warning'
      )
      if (!failed.length) return
      const errored = failed.filter(id => errors.has(id))
      const content =
        (errored.length
          ? `Prewalk: the cheaper model failed on ${errored.join(', ')}: ${errors.get(errored[0])}. `
          : `Prewalk: the spec failed on ${failed.join(', ')}. `) +
        'Stop now. Report what failed and where you stopped, in a few lines; never loosen the test. Scott starts a fresh frontier session with /prewalk next.'
      return {
        entries: [
          ...event.entries,
          {
            type: 'custom_message',
            customType: 'prewalk',
            display: false,
            content
          }
        ]
      }
    }
  })

  /**
   * The plan a session last bound: this session's own entries, or an earlier session's page.
   * @param {any} ctx
   * @param {string} [earlier] the earlier session's id
   */
  const bound_in = async (ctx, earlier) => {
    const own = (ctx.sessionManager.getEntries?.() ?? [])
      .filter(entry => entry.type === 'custom' && entry.customType === 'prewalk' && entry.data?.kind === 'bind')
      .at(-1)?.data?.node
    const name = earlier ? await bound_in_page(sessions, earlier) : own
    return name ? find_plan(name, [...folders(), ...parked_folders(plans)], true) : null
  }

  pi.on('session_start', async (event, ctx) => {
    told.clear()
    on = true
    routed = false
    switches = 0
    frontier = null
    plan = null
    state = { approved: false, active: [] }
    nudge = 'none'
    compacted = false
    escalated.clear()
    verified.clear()
    proven.clear()
    errors.clear()
    failed.clear()
    models.clear()
    const parent = ctx.sessionManager.getHeader?.()?.parentSession
    const continues = event?.reason === 'new' && Boolean(parent)
    const from = event?.previousSessionFile && (event.reason === 'fork' || continues)
    past = []
    history = Promise.resolve()
    const file = await bound_in(ctx, from ? session_id_of(event.previousSessionFile) : undefined)
    if (file) bind(file, ctx)
  })

  /**
   * A fresh session on the model the plan needs, which reads the plan and asks
   * `remember` for this session's decisions instead of carrying its context.
   * @param {any} ctx
   * @param {string} [message] Scott's words after `next`, sent to the fresh session
   */
  const next = async (ctx, message = '') => {
    if (!plan) return ctx.ui.notify('Prewalk: no plan bound; type /projects <name> first', 'warning')
    const want = route({ on, ...state, escalated, proven: proven_plan() })
    const [provider, ...rest] = target.split('/')
    const model =
      want === 'cheap' && !behind_pace(meter, Date.now())
        ? ctx.modelRegistry.find(provider, rest.join('/'))
        : (frontier_of(ctx) ?? ctx.model)
    if (model && name_of(model) !== name_of(ctx.model)) await pi.setModel(model)
    const failed = state.active.filter(id => escalated.has(id))
    const kickoff = [
      `/projects ${plan_name(plan_path(folders(), plan))}`,
      state.active.length
        ? `Continue node ${state.active.join(', ')}.${failed.length ? ` Its spec failed on the cheaper model; find the cause.` : ''}`
        : 'No node is active: this is a gate. Show Scott the plan state and ask how to go on.',
      `The previous session is ${session_of(ctx)}. Read the plan, then the previous node's changes, then use remember with that session for decisions you need.`,
      ...(message ? [`Scott's message: ${message}`] : [])
    ].join('\n')
    await ctx.newSession({
      parentSession: ctx.sessionManager.getSessionFile?.(),
      withSession: async (/** @type {any} */ fresh) => fresh.sendUserMessage(kickoff)
    })
  }

  pi.registerCommand('prewalk', {
    description: 'Cheap model works approved plan nodes. /prewalk [next | provider/id | off | on]',
    handler: async (args, ctx) => {
      const arg = args?.trim() ?? ''
      const [word, ...rest] = arg.split(/\s+/)
      if (word === 'next') return next(ctx, rest.join(' '))
      if (arg === 'off' || arg === 'on') on = arg === 'on'
      else if (arg && !arg.includes(' ')) {
        target = arg
        routed = false
      } else if (arg) return ctx.ui.notify(`Prewalk: "${arg}" is not a model; type /prewalk provider/id`, 'error')
      const where = plan ? `${relative(root, plan)}, ${state.approved ? 'approved' : 'not approved'}` : 'no plan bound'
      ctx.ui.notify(
        `Prewalk ${on ? 'on' : 'off'}: ${target}; ${where}; active ${state.active.join(', ') || 'none'}`,
        'info'
      )
    }
  })
}
