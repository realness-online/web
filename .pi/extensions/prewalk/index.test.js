import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { product_import } from '../../bin/lib/product.js'
import prewalk, {
  MAX_SWITCHES,
  asks_test,
  behind_pace,
  is_spec_run,
  lost,
  own_words,
  plan_name,
  plan_named,
  plan_of,
  route,
  takes_over,
  UPSET
} from './index.js'

const { read_items } = await product_import('items')

const scratch = new URL('../../../artifacts/', import.meta.url).pathname
mkdirSync(scratch, { recursive: true })
const dir = mkdtempSync(join(scratch, 'prewalk-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const FRONTIER = { provider: 'anthropic', id: 'opus' }
const CHEAP = { provider: 'openrouter', id: 'deepseek/deepseek-v4.1-flash-1214' }

/** @param {{ gate?: string, active?: string, done?: string }} shape */
const plan_text = ({ gate = '', active = '', done = '' }) =>
  [
    '# P',
    '```mermaid',
    'flowchart TD',
    '  a1["a1 one"] --> b2["b2 two"]',
    '  b2["b2 two"] --> c3["c3 three"]',
    active && `  class ${active} active;`,
    done && `  class ${done} done;`,
    '```',
    '## Notes',
    '### Decisions',
    gate
  ].join('\n')

let pages_made = 0

/** One `custom` entry as a session page writes it. */
const session_custom = ({ type, data }) =>
  `<article itemscope itemtype="/sessions/custom" itemid="/sessions/s/${data.at}"><span itemprop="customType">${type}</span><div itemprop="data" itemscope>${Object.entries(
    data
  )
    .map(([key, value]) => `<span itemprop="${key}">${value}</span>`)
    .join('')}</div><span itemprop="timestamp">${data.at}</span></article>`

/** A pi and a ctx that record what the extension does. */
const harness = (name, session = `session-${name}`) => {
  const plans = join(dir, name, 'plans')
  mkdirSync(plans, { recursive: true })
  const sessions = join(dir, name, 'sessions')
  mkdirSync(sessions, { recursive: true })
  const page = join(sessions, `${String(++pages_made).padStart(4, '0')}_${session}.html`)
  const handlers = {}
  const commands = {}
  const notes = []
  const statuses = {}
  const marks = []
  const ctx = {
    cwd: dir,
    model: FRONTIER,
    sessionManager: {
      getSessionId: () => session,
      getSessionFile: () => `${name}.jsonl`,
      getHeader: () => ({}),
      getEntries: () => marks.map(mark => ({ type: 'custom', customType: mark.type, data: mark.data }))
    },
    newSession: async ({ withSession }) => withSession({ sendUserMessage: text => (ctx.kickoff = text) }),
    modelRegistry: { find: (provider, id) => [FRONTIER, CHEAP].find(m => m.provider === provider && m.id === id) },
    ui: {
      notify: (text, level) => notes.push({ text, level }),
      setStatus: (key, text) => (statuses[key] = text)
    }
  }
  const pi = {
    on: (event, handler) => (handlers[event] = handler),
    registerCommand: (command, { handler }) => (commands[command] = handler),
    setModel: async model => ((ctx.model = model), true),
    appendEntry: (type, data) => {
      marks.push({ type, data })
      writeFileSync(page, marks.map(session_custom).join('\n'))
    }
  }
  const orgs = join(dir, name, 'orgs')
  prewalk(/** @type {any} */ (pi), { plans, orgs, sessions })
  const file = join(plans, 'p.md')
  const api = {
    ctx,
    handlers,
    notes,
    statuses,
    marks,
    page,
    html: () => (existsSync(page) ? readFileSync(page, 'utf8') : ''),
    write: shape => {
      writeFileSync(file, plan_text(shape))
      handlers.tool_result({ toolName: 'edit', input: { path: file } }, ctx)
    },
    shell: shape => {
      writeFileSync(file, plan_text(shape))
      handlers.tool_result({ toolName: 'bash', input: { command: `sed -i '' s/x/y/ ${file}` }, isError: false }, ctx)
    },
    change: () => handlers.tool_result({ toolName: 'edit', input: { path: join(dir, 'src.js') } }, ctx),
    seed: shape => writeFileSync(file, plan_text(shape)),
    spec: ok =>
      handlers.tool_result({ toolName: 'bash', input: { command: 'node --test a.spec.js' }, isError: !ok }, ctx),
    start: event => handlers.session_start(event, ctx),
    compact: () => handlers.session_compact({}, ctx),
    turn: (message = { stopReason: 'stop' }) => handlers.turn_end({ entries: [], message }, ctx),
    command: args => commands.prewalk(args, ctx),
    read: () => handlers.tool_result({ toolName: 'read', input: { path: file } }, ctx),
    says: text => handlers.before_agent_start({ prompt: text }, ctx),
    planning: name =>
      handlers.before_agent_start({ prompt: `<skill name="projects" location="x">\nbody\n</skill>\n\n${name}` }, ctx),
    other: shape => {
      const other = join(plans, 'other.md')
      writeFileSync(other, plan_text(shape))
      handlers.tool_result({ toolName: 'edit', input: { path: other } }, ctx)
    }
  }
  /** Frontier works a1 until its spec passes, which sets the pattern. */
  api.prove = async () => {
    api.write({ gate: '- Gate 1: approved', active: 'a1' })
    await api.turn()
    api.spec(true)
    api.write({ gate: '- Gate 1: approved', done: 'a1' })
  }
  return api
}

test('spec runs, routes, and plan paths', () => {
  assert.equal(is_spec_run('node --test .pi/bin/specs/x.spec.js'), true)
  assert.equal(is_spec_run('npm --prefix apps/realness run test:browser'), true)
  assert.equal(is_spec_run('npm run check'), false)
  assert.equal(is_spec_run('cd apps/realness; npx vitest run specs/x.spec.js'), true)
  assert.equal(is_spec_run('node --test-concurrency=1 --test specs/a.spec.js'), true)
  assert.equal(is_spec_run('ls vitest*; cat vitest.config.js | head; grep -n \'"test"\' package.json'), false)
  assert.equal(is_spec_run('cat specs/scouts/halo.spec.js'), false)
  const escalated = new Set(['b2'])
  assert.equal(route({ on: true, approved: true, active: ['a1'], escalated, proven: true }), 'cheap')
  assert.equal(route({ on: true, approved: true, active: ['b2'], escalated, proven: true }), 'frontier')
  assert.equal(route({ on: true, approved: true, active: [], escalated, proven: true }), 'frontier')
  assert.equal(route({ on: true, approved: false, active: ['a1'], escalated, proven: true }), 'cheap')
  assert.equal(route({ on: false, approved: true, active: ['a1'], escalated, proven: true }), 'frontier')
  assert.equal(route({ on: true, approved: true, active: ['a1'], escalated }), 'frontier')
  assert.equal(plan_of('vault/Projects/p.md', '/r', '/r/vault/Projects'), '/r/vault/Projects/p.md')
  assert.equal(plan_of('/r/README.md', '/r', '/r/vault/Projects'), null)
})

test('an unapproved plan asks for Gate 1 once, and a passing node approves it', async () => {
  const h = harness('unapproved')
  h.write({ active: 'a1' })
  const asked = await h.turn()
  assert.match(asked.entries.at(-1).content, /no Gate 1 approval\. Stop, show the person the plan/)
  assert.equal(h.ctx.model, FRONTIER)
  assert.equal(await h.turn(), undefined)
  h.spec(true)
  h.write({ done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('the frontier works the first node; later nodes run cheap', async () => {
  const h = harness('approved')
  h.write({ gate: '- Gate 1: approved' })
  await h.turn()
  assert.equal(h.ctx.model, FRONTIER)
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  assert.equal(h.ctx.model, FRONTIER)
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  const result = await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  assert.match(result.entries[0].content, /node b2 .* run the node's own spec/)
})

test('a failing spec returns the node to the frontier model and logs it', async () => {
  const h = harness('failing')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  h.spec(false)
  const result = await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  assert.match(result.entries[0].content, /spec failed on b2\. Stop now/)
  assert.ok(h.notes.some(note => /b2 needs anthropic\/opus; type \/prewalk next/.test(note.text)))
  const html = h.html()
  assert.match(html, /itemprop="kind">escalation</)
  assert.match(html, /<span itemprop="node">b2<\/span>.*spec failed/)
})

test('a session on the cheap model stays there through a gate and the next node', async () => {
  assert.equal(MAX_SWITCHES, 2)
  const h = harness('cap')
  await h.prove()
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1,b2' })
  await h.turn()
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  assert.equal(h.notes.filter(note => /the gate needs .*\/prewalk next/.test(note.text)).length, 1)
  h.write({ gate: '- Gate 1: approved', done: 'a1,b2', active: 'c3' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('a failed node stays on the frontier model in the next session', async () => {
  const h = harness('carry')
  await h.prove()
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  h.spec(false)
  await h.turn()
  const fresh = harness('carry')
  fresh.read()
  await fresh.turn()
  assert.equal(fresh.ctx.model, FRONTIER)
})

test('/prewalk next starts a fresh session on the model the plan needs', async () => {
  const h = harness('next')
  await h.prove()
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  h.ctx.model = FRONTIER
  await h.command('next')
  assert.equal(h.ctx.model, CHEAP)
  assert.match(h.ctx.kickoff, /^\/projects p\nContinue node b2\.\nThe previous session is session-next\..*remember/s)
})

test('a plan changed by another session logs nothing here', async () => {
  const h = harness('watcher')
  h.write({ gate: '- Gate 1: approved' })
  h.seed({ gate: '- Gate 1: approved', active: 'a1' })
  h.read()
  h.seed({ gate: '- Gate 1: approved', done: 'a1' })
  h.read()
  assert.doesNotMatch(h.html(), /kind">(start|outcome)</)
  assert.equal(h.notes.filter(note => note.level === 'warning').length, 0)
})

test('Scott saying he is lost brings the frontier model back at once', async () => {
  const h = harness('lost')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  await h.says('I am struggling to understand you')
  assert.equal(h.ctx.model, FRONTIER)
  assert.match(h.html(), /<span itemprop="node">b2<\/span>.*Scott is lost/)
  await h.says('run the spec')
  assert.equal(h.ctx.model, FRONTIER)
})

test('a session that starts on the cheap model still goes back when Scott is lost', async () => {
  const first = harness('lost-fresh')
  first.write({ gate: '- Gate 1: approved', active: 'a1' })
  await first.turn()
  first.spec(true)
  first.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await first.turn()
  const h = harness('lost-fresh')
  h.ctx.model = CHEAP
  await h.planning('p')
  await h.says("I'm lost")
  assert.equal(h.ctx.model, FRONTIER)
})

test("another plan's handoff never brings the frontier model back", async () => {
  const first = harness('lost-other')
  await first.prove()
  first.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await first.turn()
  writeFileSync(first.page, first.html().replaceAll('">p<', '">q<'))
  const h = harness('lost-other')
  h.ctx.model = CHEAP
  await h.planning('p')
  await h.says("I'm lost")
  assert.equal(h.ctx.model, CHEAP)
})

/** A cheap session on plan p, with Jev answering `probability` or throwing. */
const jev_session = async (name, probability, stronger = 0) => {
  const first = harness(name)
  await first.prove()
  first.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await first.turn()
  const h = harness(name)
  h.ctx.model = CHEAP
  h.asked = []
  h.ctx.modelRegistry.getAvailableOfType = async () => [{ id: 'typesafe/jev-latest' }]
  h.ctx.modelRegistry.classify = async (_, { state }) => {
    if (probability === null) throw new Error('no Jev')
    h.asked.push(state)
    const score = state.message === 'p' ? 0.1 : probability
    return { stopReason: 'stop', answers: { upset: { probability: score }, stronger: { probability: stronger } } }
  }
  return h
}

test('Jev hearing Scott upset brings the frontier model back and says act now', async () => {
  const h = await jev_session('upset', 0.83)
  await h.planning('p')
  const result = await h.says('you should have auto summarized just done it')
  assert.equal(h.ctx.model, FRONTIER)
  assert.match(result.message.content, /Act on his message now/)
  await h.says('fine, go on')
  assert.ok(!h.notes.some(note => /\/prewalk next/.test(note.text)))
  assert.match(h.html(), /Scott is upset/)
})

test('Jev hearing a request for a stronger model, in any words, brings the frontier model back', async () => {
  const h = await jev_session('stronger', 0.1, 0.83)
  await h.planning('p')
  await h.says('stop using the cheap one')
  assert.equal(h.ctx.model, FRONTIER)
  assert.match(h.html(), /Scott asked for a stronger model/)
})

test('a calm message, or a Jev error, keeps the cheap model', async () => {
  for (const [name, probability] of [
    ['calm', 0.13],
    ['jev-error', null]
  ]) {
    const h = await jev_session(name, probability)
    await h.planning('p')
    assert.equal(await h.says('run the spec'), undefined)
    assert.equal(h.ctx.model, CHEAP, name)
    assert.equal(
      h.notes.some(note => /Jev failed: no Jev/.test(note.text)),
      probability === null,
      name
    )
  }
})

test('an upset first message binds the plan before it switches', async () => {
  const h = await jev_session('upset-bind', 0.95)
  await h.planning("p this isn't what i asked for")
  assert.equal(h.ctx.model, FRONTIER)
  assert.ok(h.notes.some(note => /Prewalk: bound to p\.md/.test(note.text)))
})

test('with no active node, Jev is never asked', async () => {
  const h = await jev_session('no-node', 0.95)
  await h.planning('p')
  h.seed({ gate: '- Gate 1: approved', done: 'b2' })
  h.read()
  h.asked.length = 0
  await h.says('this is wrong')
  assert.deepEqual(h.asked, [])
})

test("Jev reads only Scott's own words, with his last two messages for mood", async () => {
  assert.equal(own_words('<skill name="x">\nbody\n</skill>\n\nfix ```\ncode\n``` it'), 'fix  it')
  const h = await jev_session('mood', 0.2)
  await h.planning('p')
  await h.says('hmm')
  await h.says('no')
  await h.says("okay fix and we'll start again")
  assert.deepEqual(h.asked.at(-1), { earlier: ['hmm', 'no'], message: "okay fix and we'll start again" })
  assert.ok(h.asked.every(state => !state.message.includes('<skill')))
})

test("the upset cutoff fits Scott's labeled messages", () => {
  const labels = read_items(
    readFileSync(
      new URL('../../../orgs/+realness/Projects/project-performance/upset-labels.html', import.meta.url),
      'utf8'
    ),
    'prewalk/upset-label'
  )
  assert.ok(labels.length >= 30)
  const wrong = labels.filter(label => (label.upset === 'true') !== Number(label.jev) >= UPSET)
  assert.ok(wrong.length <= labels.length / 10, `${wrong.length} of ${labels.length} wrong`)
})

test('only a lost Scott brings the frontier model back', () => {
  for (const text of ['I am lost', 'i’m confused', 'struggling to understand you', 'makes no sense', 'too much detail'])
    assert.equal(lost(text), true, text)
  for (const text of ['Lost uncommitted work: replay its session edits', 'run the spec', 'plan node s1'])
    assert.equal(lost(text), false, text)
})

test('asking for the smarter model brings the frontier model back', () => {
  for (const text of [
    'and i want you to use the smarter model',
    'switch the fucking model!!!!',
    'use a better model',
    'use opus for this'
  ])
    assert.equal(lost(text), true, text)
  for (const text of ['the model registry', 'judge model is Sonnet']) assert.equal(lost(text), false, text)
})

test('a cheap-model error turn returns the session to the frontier model with a notice', async () => {
  const h = harness('error')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  const result = await h.turn({ stopReason: 'error', errorMessage: 'provider 503' })
  assert.equal(h.ctx.model, CHEAP)
  assert.match(result.entries[0].content, /cheaper model failed on b2: provider 503\. Stop now/)
  assert.ok(h.notes.some(note => /b2 needs anthropic\/opus; type \/prewalk next/.test(note.text)))
  assert.match(h.html(), /<span itemprop="node">b2<\/span>.*model error: provider 503/)
  assert.equal(await h.turn(), undefined)
})

test('each node leaving active logs one outcome beside the escalations', async () => {
  const h = harness('outcome')
  await h.prove()
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  await h.turn()
  h.write({ gate: '- Gate 1: approved', done: 'a1,b2' })
  const html = h.html()
  const outcomes = html.split('<article').filter(item => item.includes('itemprop="kind">outcome<'))
  assert.equal(outcomes.length, 2)
  assert.match(
    outcomes[0],
    /itemprop="node">a1<.*itemprop="status">done<.*itemprop="models">anthropic\/opus<.*itemprop="spec">passed<.*itemprop="escalated">no</s
  )
  assert.match(
    outcomes[1],
    /itemprop="node">b2<.*itemprop="models">anthropic\/opus, openrouter\/deepseek\/deepseek-v4.1-flash-1214<.*itemprop="spec">none<.*itemprop="escalated">no</s
  )
  assert.match(html, /itemprop="kind">escalation</)
})

test('an error turn on the frontier model changes nothing', async () => {
  const h = harness('frontier-error')
  h.write({ gate: '- Gate 1: approved' })
  assert.equal(await h.turn({ stopReason: 'error', errorMessage: 'x' }), undefined)
  assert.equal(h.ctx.model, FRONTIER)
})

test('a node finished without a passing spec is flagged; a verified one is not', async () => {
  const h = harness('finished')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  h.write({ gate: '- Gate 1: approved', done: 'a1,b2' })
  assert.deepEqual(
    h.notes.filter(note => note.level === 'warning').map(note => note.text),
    ['Prewalk: b2 finished without a passing spec']
  )
  await h.turn()
  assert.equal(h.ctx.model, FRONTIER)
})

test('a plan changed through bash is read again', async () => {
  const h = harness('shell')
  h.write({ gate: '- Gate 1: approved' })
  await h.prove()
  h.shell({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  h.shell({ gate: '- Gate 1: approved', done: 'a1,b2' })
  assert.match(h.html(), /itemprop="kind">outcome<\/span><span itemprop="node">b2</)
})

test('work on an approved plan with no active node is told to mark one, once', async () => {
  const h = harness('nudge')
  h.write({ gate: '- Gate 1: approved' })
  h.change()
  const result = await h.turn()
  assert.match(result.entries[0].content, /no active node\. If this is node work, mark the node `active`/)
  h.change()
  assert.equal(await h.turn(), undefined)
  await h.prove()
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('/prewalk off keeps the frontier model', async () => {
  const h = harness('off')
  await h.prove()
  await h.command('off')
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, FRONTIER)
  await h.command('on')
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('a plan whose node passed its spec keeps its nodes cheap in a new session', async () => {
  const h = harness('found')
  await h.prove()
  const fresh = harness('found')
  fresh.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await fresh.turn()
  assert.equal(fresh.ctx.model, CHEAP)
  const other = harness('none')
  await other.turn()
  assert.equal(other.ctx.model, FRONTIER)
})

test('a session that has not read the plan stays on the frontier model', async () => {
  const h = harness('untouched')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
  const fresh = harness('untouched')
  fresh.seed({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await fresh.turn()
  assert.equal(fresh.ctx.model, FRONTIER)
  assert.equal(fresh.notes.filter(note => /on openrouter\//.test(note.text)).length, 0)
})

test('a manual switch to the cheap model that errors is left alone', async () => {
  const h = harness('manual')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.ctx.model = CHEAP
  const result = await h.turn({ stopReason: 'error', errorMessage: 'This operation was aborted' })
  assert.equal(result, undefined)
  assert.equal(h.ctx.model, CHEAP)
  assert.doesNotMatch(h.html(), /model error/)
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('each entry lands on the page of the session that wrote it', async () => {
  const h = harness('session-id')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  assert.match(h.page, /_session-session-id\.html$/)
  assert.match(h.html(), /itemprop="kind">start</)
})

test('a node entering active logs one start item with the model', async () => {
  const h = harness('start')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  const html = h.html()
  const starts = html.split('<article').filter(item => item.includes('itemprop="kind">start<'))
  assert.equal(starts.length, 1)
  assert.match(starts[0], /itemprop="node">a1<.*itemprop="model">anthropic\/opus<.*itemprop="plan">p</s)
})

test('/projects <name> finds the plan by folder, file, or part of its name', () => {
  const plans = join(dir, 'named')
  mkdirSync(join(plans, 'realness-scouts'), { recursive: true })
  writeFileSync(join(plans, 'realness-scouts', 'index.md'), '')
  writeFileSync(join(plans, 'realness-presentation.md'), '')
  const ask = name => plan_named(`<skill name="projects" location="x">\nbody\n</skill>\n\n${name}`, plans)
  assert.equal(ask('realness-scouts'), join(plans, 'realness-scouts', 'index.md'))
  assert.equal(ask('realness-presentation more words'), join(plans, 'realness-presentation.md'))
  assert.equal(ask('presentation'), join(plans, 'realness-presentation.md'))
  assert.equal(ask('realness'), null)
  assert.equal(plan_named('read the scouts plan', plans), null)
  assert.equal(plan_named('/planninqg presentation', plans), join(plans, 'realness-presentation.md'))
})

test('/projects <name> binds a plan in an org folder', async () => {
  const h = harness('org-plan')
  const org_plan = join(dir, 'org-plan', 'orgs', '+crew', 'Projects', 'seeq-jev', 'index.md')
  mkdirSync(dirname(org_plan), { recursive: true })
  writeFileSync(org_plan, '- Gate 1: approved\n')
  await h.planning('seeq-jev')
  assert.equal(h.statuses.plan, 'seeq-jev')
})

test('/projects <name> binds an archived plan, and follows it back to the plans folder', async () => {
  const h = harness('archived')
  const archived = join(dir, 'archived', 'Archive', 'Projects', 'realness-gui.md')
  const back = join(dir, 'archived', 'plans', 'realness-gui.md')
  mkdirSync(dirname(archived), { recursive: true })
  writeFileSync(archived, '')
  await h.planning('gui')
  assert.equal(h.statuses.plan, 'realness-gui')
  assert.match(h.notes.at(-1).text, /bound to .*Archive\/Projects\/realness-gui\.md/)
  renameSync(archived, back)
  h.notes.length = 0
  h.handlers.tool_result({ toolName: 'bash', input: { command: `mv ${archived} ${back}` }, isError: false }, h.ctx)
  assert.equal(h.statuses.plan, 'realness-gui')
})

test('reading an approved plan with an active node binds an unbound session', async () => {
  const h = harness('read-only')
  await h.prove()
  const idle = harness('read-only')
  idle.seed({ gate: '- Gate 1: approved', done: 'a1' })
  idle.read()
  await idle.turn()
  assert.equal(idle.statuses.plan, undefined)
  const fresh = harness('read-only')
  fresh.seed({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  fresh.read()
  await fresh.turn()
  assert.equal(fresh.ctx.model, CHEAP)
})

test('/projects with words that name no plan binds the first plan read', async () => {
  const h = harness('described')
  h.other({})
  const fresh = harness('described')
  fresh.seed({})
  await fresh.planning('the plan we just had loaded')
  assert.equal(fresh.statuses.plan, undefined)
  fresh.read()
  assert.equal(fresh.statuses.plan, 'p')
})

test('reading another plan never moves a bound session', async () => {
  const h = harness('read-bound')
  h.other({ gate: '- Gate 1: approved' })
  h.seed({ gate: '- Gate 1: approved', active: 'a1' })
  h.read()
  assert.equal(h.statuses.plan, 'other')
})

test('/projects binds the plan; other plans with active nodes are ignored', async () => {
  const h = harness('bound')
  await h.prove()
  const fresh = harness('bound')
  fresh.seed({ gate: '- Gate 1: approved', done: 'a1' })
  fresh.planning('p')
  fresh.other({ gate: '- Gate 1: approved', active: 'a1' })
  await fresh.turn()
  assert.equal(fresh.ctx.model, FRONTIER)
  fresh.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await fresh.turn()
  assert.equal(fresh.ctx.model, CHEAP)
})

test('an edited approved plan takes over from an unapproved or idle one', () => {
  const idle = { approved: true, active: [] }
  const working = { approved: true, active: ['s1'] }
  assert.equal(takes_over({ approved: false, active: [] }, idle), true)
  assert.equal(takes_over(idle, working), true)
  assert.equal(takes_over(working, { approved: true, active: ['b2'] }), false)
  assert.equal(takes_over(idle, idle), false)
  assert.equal(takes_over({ approved: false, active: [] }, { approved: false, active: ['a1'] }), false)
})

test('the session moves to the approved plan it works, and says so', async () => {
  const h = harness('takeover')
  h.other({})
  assert.match(h.notes.at(-1).text, /bound to other\.md, no Gate 1 line; a passing node approves it/)
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  assert.match(h.notes.at(-1).text, /bound to p\.md \(Gate 1 approved\)/)
  await h.turn()
  h.spec(true)
  h.write({ gate: '- Gate 1: approved', done: 'a1', active: 'b2' })
  await h.turn()
  assert.equal(h.ctx.model, CHEAP)
})

test('a /new session does not carry the previous session plan; a fork does', async () => {
  const h = harness('gap')
  h.write({ gate: '- Gate 1: approved' })
  const fresh = harness('gap', 'session-gap-new')
  await fresh.start({ reason: 'new', previousSessionFile: '/s/2026-11-28T00-10-22-386Z_session-gap.html.gz' })
  assert.equal(fresh.statuses.plan, undefined)
  const gap = harness('gap', 'session-gap-continued')
  gap.ctx.sessionManager.getHeader = () => ({ parentSession: '/s/old-parent.jsonl' })
  await gap.start({ reason: 'new', previousSessionFile: '/s/2026-11-28T00-10-22-386Z_session-gap.html.gz' })
  assert.equal(gap.statuses.plan, 'p')
  const forked = harness('gap', 'session-gap-fork')
  await forked.start({ reason: 'fork', previousSessionFile: '/s/2026-11-28T00-10-22-386Z_session-gap.html.gz' })
  assert.equal(forked.statuses.plan, 'p')
})

test('the bound plan is named in a status the footer shows', () => {
  const h = harness('status')
  h.write({ gate: '- Gate 1: approved' })
  assert.equal(h.statuses.plan, 'p')
  assert.equal(plan_name('realness-scouts/index.md'), 'realness-scouts')
})

test('each entry marks the session', async () => {
  const h = harness('session-mark')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  await h.turn()
  assert.deepEqual(
    h.marks.map(mark => [mark.type, mark.data.kind, mark.data.node]),
    [
      ['prewalk', 'start', 'a1'],
      ['prewalk', 'bind', 'p']
    ]
  )
})

test('after compaction the next run hears the bound plan once', async () => {
  const h = harness('compacted')
  h.write({ gate: '- Gate 1: approved', active: 'a1' })
  assert.equal(await h.says('go on'), undefined)
  h.compact()
  const told = await h.says('go on')
  assert.match(
    told.message.content,
    /compacted\. You are working on the plan p\.md\. Active nodes: a1\. Gate 1 is approved\./
  )
  assert.equal(told.message.display, false)
  assert.equal(await h.says('go on'), undefined)
})

test('compaction with no bound plan adds nothing', async () => {
  const h = harness('compacted-unbound')
  h.compact()
  assert.equal(await h.says('go on'), undefined)
})

test('words after next travel to the fresh session instead of naming a model', async () => {
  const a = await harness('words-after-next')
  a.start({ reason: 'new' })
  a.seed({ gate: '- Gate 1: approved', active: 'a1' })
  await a.planning('p')
  await a.command('next yes add fix')
  assert.match(a.ctx.kickoff, /Continue node a1/)
  assert.match(a.ctx.kickoff, /Scott's message: yes add fix/)
  assert.equal(a.notes.filter(n => n.level === 'error').length, 0)
})

test('an unknown multi-word target is refused and the route stays', async () => {
  const a = await harness('refuse-multi')
  a.start({ reason: 'new' })
  await a.command('cheap ok')
  const before = a.notes.map(n => n.text).join('\n')
  await a.command('not a model')
  assert.match(a.notes.at(-1).text, /is not a model/)
  assert.equal(a.notes.at(-1).level, 'error')
  assert.ok(!a.notes.some(n => n.text.includes('routing off')))
  assert.ok(before.length > 0)
})

test('only a step whose done-when asks for a spec warns about a missing one', () => {
  const plan = [
    '| id | goal | effort | done when |',
    '| --- | --- | --- | --- |',
    '| ~~a1~~ ✓ | A tested step | cheap | A spec: the page loads |',
    '| **a2** ◐ | A looked-at step | cheap | Scott reads the page |',
    '| ~~a3~~ ✓ | A tested step, struck | cheap | `npm test` passes |'
  ].join('\n')
  assert.equal(asks_test(plan, 'a1'), true)
  assert.equal(asks_test(plan, 'a2'), false)
  assert.equal(asks_test(plan, 'a3'), true)
  assert.equal(asks_test(plan, 'gone'), true)
})

test('behind_pace keeps Claude when its weekly meter trails the week', () => {
  const now = Date.parse('2026-12-18T12:00:00Z')
  const reset = (now + 3.5 * 86_400_000) / 1000
  assert.equal(behind_pace({ used: 0.3, reset }, now), true)
  assert.equal(behind_pace({ used: 0.5, reset }, now), false)
  assert.equal(behind_pace({ used: 0.47, reset }, now), false)
  assert.equal(behind_pace(null, now), false)
})

test('a queued /skill:projects <name> binds on input, which pi runs for queued messages', async () => {
  const h = harness('queued')
  h.seed({})
  await h.planning('p')
  const fresh = join(dir, 'queued', 'plans', 'thoughts-in-the-vault.md')
  writeFileSync(fresh, plan_text({}))
  await h.handlers.input({ text: '/skill:projects thoughts-in-the-vault', source: 'interactive' }, h.ctx)
  assert.equal(h.statuses.plan, 'thoughts-in-the-vault')
})

test('"load the project" becomes the projects command for the newest active project, and binds it', async () => {
  const h = harness('load-words')
  h.seed({})
  await h.planning('p')
  const archived = join(dir, 'load-words', 'Archive', 'Projects', 'p.md')
  mkdirSync(dirname(archived), { recursive: true })
  renameSync(join(dir, 'load-words', 'plans', 'p.md'), archived)
  writeFileSync(join(dir, 'load-words', 'plans', 'thoughts-in-the-vault.md'), plan_text({}))
  const out = await h.handlers.input({ text: 'follow protocal. load the project!!!', source: 'interactive' }, h.ctx)
  assert.deepEqual(out, { action: 'transform', text: '/skill:projects thoughts-in-the-vault' })
  assert.equal(h.statuses.plan, 'thoughts-in-the-vault')
})

test('"load the plan" keeps the bound active project; "load the other plan" picks by name', async () => {
  const h = harness('load-bound')
  h.seed({})
  await h.planning('p')
  writeFileSync(join(dir, 'load-bound', 'plans', 'other.md'), plan_text({}))
  assert.equal(
    (await h.handlers.input({ text: 'load the plan', source: 'interactive' }, h.ctx)).text,
    '/skill:projects p'
  )
  assert.equal(
    (await h.handlers.input({ text: 'load the other plan', source: 'interactive' }, h.ctx)).text,
    '/skill:projects other'
  )
  assert.equal(h.statuses.plan, 'other')
  assert.equal(
    await h.handlers.input({ text: 'how do I load the page faster', source: 'interactive' }, h.ctx),
    undefined
  )
})
