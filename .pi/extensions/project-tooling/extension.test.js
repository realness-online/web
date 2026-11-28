import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(new URL('../../..', import.meta.url))
const base = join(harness, 'artifacts', `project-tooling-test-${process.pid}`)
mkdirSync(base, { recursive: true })

const { loadExtensions } =
  await import('../../runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js')
const loaded = await loadExtensions([resolve(import.meta.dirname, 'index.js')], base)
const extension = loaded.extensions[0]
const tool = extension.tools.get('project_tooling').definition
const command = extension.commands.get('ptooling')

const make_ctx = () => {
  const widgets = []
  const notes = []
  return {
    widgets,
    notes,
    cwd: base,
    ui: {
      setWidget: (name, content) => widgets.push({ name, content }),
      notify: (text, level) => notes.push({ text, level })
    }
  }
}

test.after(() => rmSync(base, { recursive: true, force: true }))

test('the loaded extension registers its tool and command', () => {
  assert.deepEqual(loaded.errors, [])
  assert.equal(tool.name, 'project_tooling')
  assert.equal(command.hidden, true)
})

test('all projects read as a menu of scripts, folders, and notes', async () => {
  const updates = []
  const result = await tool.execute('call', {}, undefined, text => updates.push(text), make_ctx())
  assert.match(updates[0].content[0].text, /^Reading tooling for /)
  const text = result.content[0].text
  assert.match(text, /### realness \(apps\/realness\)/)
  assert.match(text, /`package\.json` scripts by purpose \(\d+ total\):/)
  assert.match(text, /- (test|lint|type|build|deploy|logs|dev|other): `/)
  assert.ok(result.details.projects >= 2)
})

test('one project is read the same way', async () => {
  const result = await tool.execute('call', { project: 'realness' }, undefined, undefined, make_ctx())
  assert.equal(result.details.projects, 1)
  assert.doesNotMatch(result.content[0].text, /### seeq-app/)
  assert.doesNotMatch(result.content[0].text, /Not found under/)
})

test('an unknown project lists what is available instead', async () => {
  const result = await tool.execute('call', { project: 'no-such-project' }, undefined, undefined, make_ctx())
  assert.equal(result.details.projects, 0)
  assert.match(result.content[0].text, /Not found under work\/ or apps\/: no-such-project\. Available: /)
  assert.match(result.content[0].text, /realness/)
})

test('/ptooling with no argument clears its widget', async () => {
  const ctx = make_ctx()
  await command.handler('', ctx)
  assert.deepEqual(ctx.widgets, [{ name: 'ptooling', content: undefined }])
  assert.deepEqual(ctx.notes, [{ text: 'project-tooling: results cleared', level: 'info' }])
})

test('/ptooling names the project and shows the menu as widget lines', async () => {
  const ctx = make_ctx()
  await command.handler('realness', ctx)
  assert.deepEqual(ctx.notes, [{ text: 'project-tooling: realness', level: 'info' }])
  const [{ name, content }] = ctx.widgets
  assert.equal(name, 'ptooling')
  assert.match(content[0], /^### realness \(apps\/realness\)$/)
  assert.ok(content.length > 1)
})

test('/ptooling all shows every project, and names the ones it cannot find', async () => {
  const ctx = make_ctx()
  await command.handler('all', ctx)
  assert.match(ctx.widgets[0].content.join('\n'), /### realness/)
  const missing = make_ctx()
  await command.handler('not-a-project', missing)
  assert.match(missing.widgets[0].content.join('\n'), /Not found under work\/ or apps\/: not-a-project\./)
})
