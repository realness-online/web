import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(new URL('../../..', import.meta.url))
const base = join(harness, 'artifacts', `memory-extension-test-${process.pid}`)
const agent = join(base, 'agent')
const vault = join(base, 'vault')

rmSync(base, { recursive: true, force: true })
mkdirSync(join(agent, 'sessions'), { recursive: true })
mkdirSync(join(vault, 'Projects'), { recursive: true })
writeFileSync(join(vault, 'Projects/Plans.md'), '# Plans\n\nThe poster needs a landscape layout.\n')
mkdirSync(join(base, 'orgs'), { recursive: true })
process.env.PI_CODING_AGENT_DIR = agent
process.env.PI_CODING_AGENT_SESSION_DIR = join(agent, 'sessions')
process.env.REALNESS_VAULT = vault
const fake_cli = join(base, 'realness.js')
writeFileSync(
  fake_cli,
  "process.stdout.write(JSON.stringify({ sessions: process.argv.includes('sessions') ? ['people/+1/vault/Sessions/a.html.gz'] : [] }))"
)
process.env.REALNESS_CLI = fake_cli
process.env.PI_SESSION_READER = resolve(harness, '.pi/runtime/node_modules/.bin/pi-session-read')

const { loadExtensions } =
  await import('../../runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js')

const loaded = await loadExtensions([resolve(import.meta.dirname, 'index.js')], base)
const extension = loaded.extensions[0]
const tool = extension.tools.get('remember').definition
const command = extension.commands.get('remember')

const write_session = (name, id, text) =>
  writeFileSync(
    join(agent, 'sessions', name),
    [
      JSON.stringify({ type: 'session', version: 3, id, cwd: '/home/person/realness/work/realness' }),
      JSON.stringify({
        type: 'message',
        id: `u-${id}`,
        timestamp: '2026-09-18T00:00:01.000Z',
        message: { role: 'user', content: [{ type: 'text', text }] }
      }),
      JSON.stringify({
        type: 'message',
        id: `a-${id}`,
        timestamp: '2026-09-18T00:00:02.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'The fix is in as-figure.vue.' }] }
      })
    ].join('\n')
  )

const search = (params, ctx) => tool.execute('call', { action: 'search', ...params }, undefined, undefined, ctx)

test.after(() => rmSync(base, { recursive: true, force: true }))

test('the loaded extension registers its tool and command', () => {
  assert.deepEqual(loaded.errors, [])
  assert.equal(tool.name, 'remember')
  assert.equal(command.description.startsWith('Search past sessions'), true)
})

test('search without words is refused', async () => {
  await assert.rejects(search({}), /query is required/)
  await assert.rejects(search({ query: '   ' }), /query is required/)
})

test('index reports progress and the store it wrote', async () => {
  write_session('2026-09-18T00-00-00-000Z_a.jsonl', 'session-a', 'how do we fix the landscape poster crash')
  const updates = []
  const result = await tool.execute('call', { action: 'index' }, undefined, text => updates.push(text), undefined)
  assert.match(updates[0].content[0].text, /^Indexing sessions\.\.\.$/)
  assert.match(result.content[0].text, /^Indexed 1 of 1 session file\(s\); \d+ turn\(s\) read\./)
  assert.match(result.content[0].text, /Store: .*memory\.db - 1 turns across 1 sessions\./)
  assert.equal(result.details.indexed, 1)
})

test('stats names the store, its turns, and its size', async () => {
  const result = await tool.execute('call', { action: 'stats' }, undefined, undefined, undefined)
  assert.match(result.content[0].text, /memory\.db\n1 turns, 1 sessions, \d+\.\d MB/)
  assert.equal(result.details.turns, 1)
})

test('search answers with a match, its project, and the file to reopen', async () => {
  const result = await search({ query: 'poster' })
  assert.match(result.content[0].text, /^1 match for "poster"/)
  assert.match(result.content[0].text, /realness\n {3}how do we fix the landscape poster crash/)
  assert.match(result.content[0].text, /2026-09-18T00-00-00-000Z_a\.jsonl$/)
  assert.equal(result.details.count, 1)
})

test('search leaves out the session it was asked from', async () => {
  const ctx = { sessionManager: { getSessionId: () => 'session-a' } }
  const result = await search({ query: 'poster' }, ctx)
  assert.equal(result.details.count, 0)
  assert.match(result.content[0].text, /^No past sessions match "poster"\.$/)
})

test('a settled agent reindexes, and vault notes join the answer', async () => {
  write_session('2026-09-18T00-00-03-000Z_b.jsonl', 'session-b', 'a second poster note')
  for (const handler of extension.handlers.get('agent_settled')) await handler({}, undefined)
  const result = await search({ query: 'poster' })
  assert.equal(result.details.count, 2)
  assert.match(result.content[0].text, /Vault notes \(read one with action note\):\n- Projects\/Plans\.md\n/)
  assert.equal(result.details.notes, 1)
})

test('the note action reads the note it was given', async () => {
  const result = await tool.execute('call', { action: 'note', path: 'Projects/Plans.md' }, undefined, undefined)
  assert.match(result.content[0].text, /^# Plans\n\nThe poster needs a landscape layout\./)
  assert.equal(result.details.path, 'Projects/Plans.md')
})

test('the note action refuses anything that is not a plain markdown note', async () => {
  for (const path of ['../outside.md', 'notes.txt', '.hidden/note.md', '/etc/passwd', '']) {
    await assert.rejects(
      tool.execute('call', { action: 'note', path }, undefined, undefined),
      /path must be a \.md note inside the vault/,
      `path ${JSON.stringify(path)}`
    )
  }
})

test('q4: lists sessions other people shared, and nothing when none match', async () => {
  const { format_shared } = await import('./shared.js')
  assert.equal(format_shared([]), '')
  assert.match(
    format_shared(['people/+1/vault/Sessions/a.html.gz']),
    /Shared sessions[^\n]*\n- people\/\+1\/vault\/Sessions\/a\.html\.gz$/
  )
})

test('q4: searches only your own sessions unless asked to widen', async () => {
  const own = await tool.execute('own', { action: 'search', query: 'poster' })
  assert.doesNotMatch(own.content[0].text, /Shared sessions/)
  assert.equal(own.details.shared, 0)
  const wide = await tool.execute('wide', { action: 'search', query: 'poster', others: true })
  assert.match(wide.content[0].text, /Shared sessions[^\n]*\n- people\/\+1\/vault\/Sessions\/a\.html\.gz/)
})

test('/remember asks for words when given none', async () => {
  const notes = []
  const ctx = {
    ui: { notify: (text, level) => notes.push({ text, level }) },
    sessionManager: { getSessionId: () => '' }
  }
  await command.handler('', ctx)
  assert.deepEqual(notes, [{ text: 'remember: usage /remember <words>', level: 'info' }])
})

test('related follows a plan to its nodes and the sessions that touched it', async () => {
  write_session('2026-09-18T00-00-03-000Z_b.jsonl', 'session-b', 'edit vault/Projects/Plans.md to fix the poster')
  await tool.execute('call', { action: 'index' }, undefined, undefined, undefined)
  const result = await tool.execute('call', { action: 'related', path: 'Plans' }, undefined, undefined, undefined)
  const text = result.content[0].text
  assert.match(text, /^Plans \(plan\) vault\/Projects\/Plans\.md/)
  assert.match(text, /Sessions that touched it \(newest first\):\n- .*_b\.jsonl/)
})

test('related says so when nothing matches', async () => {
  const result = await tool.execute(
    'call',
    { action: 'related', path: 'no-such-plan' },
    undefined,
    undefined,
    undefined
  )
  assert.match(result.content[0].text, /^No plan or node matches "no-such-plan"\.$/)
})

test('unwritten lists a decision-like turn the plan has no line for', async () => {
  write_session(
    '2026-09-18T00-00-04-000Z_c.jsonl',
    'session-c',
    "we'll drop the cache tomorrow, edit vault/Projects/Plans.md"
  )
  await tool.execute('call', { action: 'index' }, undefined, undefined, undefined)
  const result = await tool.execute('call', { action: 'unwritten', path: 'Plans' }, undefined, undefined, undefined)
  assert.match(result.content[0].text, /^Unwritten decisions for Plans:/)
  assert.match(result.content[0].text, /we'll drop the cache tomorrow/)
})

test("the settle index runs in its own process, not on pi's event loop", async () => {
  const { settle } = await import('./settle-run.js')
  const { EventEmitter } = await import('node:events')
  let launched
  const start = (command, args) => {
    launched = { command, args }
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    setTimeout(() => {
      child.stdout.emit('data', '{"scanned":1,"indexed":1,"turns":2}')
      child.emit('exit', 0)
    }, 0)
    return child
  }
  const { code, out } = await settle({ json: true }, start)
  assert.equal(code, 0)
  assert.deepEqual(JSON.parse(out), { scanned: 1, indexed: 1, turns: 2 })
  assert.equal(launched.command, process.execPath)
  assert.match(launched.args[0], /memory\/settle\.js$/)
  assert.equal(launched.args.includes('--json'), true)
  assert.equal(launched.args.includes('--sessions-only'), false)
})
