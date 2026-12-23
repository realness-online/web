import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(new URL('../../..', import.meta.url))
const base = join(harness, 'artifacts', `memory-extension-test-${process.pid}`)
const agent = join(base, 'agent')
const bin = join(base, 'bin')

rmSync(base, { recursive: true, force: true })
mkdirSync(agent, { recursive: true })
mkdirSync(bin, { recursive: true })
writeFileSync(join(bin, 'realness-model-pass'), '#!/bin/sh\necho tok\n')
chmodSync(join(bin, 'realness-model-pass'), 0o755)
const fake_cli = join(base, 'realness.js')
writeFileSync(fake_cli, "process.stdout.write(JSON.stringify({ sessions: ['people/+1/vault/Sessions/a.html.gz'] }))")
process.env.PI_CODING_AGENT_DIR = agent
process.env.REALNESS_CLI = fake_cli
process.env.PATH = `${bin}:${process.env.PATH}`

/** @type {{ auth: string | undefined, body: Record<string, any> }[]} */
const seen = []
let status = 200
const server = createServer((request, response) => {
  let body = ''
  request.on('data', chunk => (body += chunk))
  request.on('end', () => {
    seen.push({ auth: request.headers.authorization, body: JSON.parse(body) })
    response.statusCode = status
    response.end(JSON.stringify({ text: `answer for ${JSON.parse(body).action}`, details: { count: 1 } }))
  })
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
process.env.REALNESS_URL = `http://127.0.0.1:${server.address().port}`

const { loadExtensions } =
  await import('../../runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js')

const loaded = await loadExtensions([resolve(import.meta.dirname, 'index.js')], base)
const extension = loaded.extensions[0]
const tool = extension.tools.get('remember').definition
const command = extension.commands.get('remember')

test.after(() => {
  server.close()
  rmSync(base, { recursive: true, force: true })
})

test('the loaded extension registers its tool and command, and indexes nothing', () => {
  assert.deepEqual(loaded.errors, [])
  assert.equal(tool.name, 'remember')
  assert.equal(command.description.startsWith('Search past sessions'), true)
  assert.equal(extension.handlers.has('agent_settled'), false)
  assert.equal(tool.parameters.properties.action.enum.includes('index'), false)
})

test('k5: on the Mac, remember answers from sync with the sign-in pass', async () => {
  seen.length = 0
  const ctx = { sessionManager: { getSessionId: () => 'session-a' } }
  const result = await tool.execute('call', { action: 'where', path: 'graph-memory' }, undefined, undefined, ctx)
  assert.equal(result.content[0].text, 'answer for where')
  assert.equal(result.details.source, 'sync')
  assert.equal(seen[0].auth, 'Bearer tok')
  assert.deepEqual(seen[0].body, { action: 'where', path: 'graph-memory', exclude_session: 'session-a' })
})

test('k6: no memory.db is opened or made', async () => {
  await tool.execute('call', { action: 'search', query: 'poster' }, undefined, undefined)
  assert.equal(existsSync(join(agent, 'memory.db')), false)
})

test('k6: a sync failure surfaces', async () => {
  status = 503
  try {
    await assert.rejects(tool.execute('call', { action: 'search', query: 'poster' }, undefined, undefined), /503/)
  } finally {
    status = 200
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

test('/remember asks for words when given none, and asks sync otherwise', async () => {
  const notes = []
  const ctx = {
    ui: { notify: (text, level) => notes.push({ text, level }) },
    sessionManager: { getSessionId: () => '' }
  }
  await command.handler('', ctx)
  assert.deepEqual(notes, [{ text: 'remember: usage /remember <words>', level: 'info' }])
  seen.length = 0
  await command.handler('poster', ctx).catch(() => {})
  assert.equal(seen[0].body.action, 'search')
  assert.equal(seen[0].body.query, 'poster')
})
