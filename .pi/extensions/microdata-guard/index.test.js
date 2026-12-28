import { test } from 'node:test'
import assert from 'node:assert/strict'
import guard from './index.js'

let handler
guard({ on: (name, fn) => name === 'tool_call' && (handler = fn) })
const cwd = process.cwd()
const blocks = (toolName, input) => Boolean(handler({ toolName, input }, { cwd }))

test('a new data file written as JSON is blocked', () => {
  assert.equal(blocks('write', { path: 'artifacts/x/push-verified.json', content: '{}' }), true)
})

test('code that saves data to a JSON file is blocked', () => {
  assert.equal(blocks('write', { path: 'a.js', content: "writeFileSync('runs.jsonl', line)" }), true)
})

test('echo into a JSON file is blocked', () => {
  assert.equal(blocks('bash', { command: 'echo \'{"a":1}\' > todo-cleanup.json' }), true)
})

test('a config file runs', () => {
  assert.equal(blocks('write', { path: 'new-app/package.json', content: '{}' }), false)
})

test('saving a tool output runs', () => {
  assert.equal(blocks('bash', { command: 'curl -s api.example.com > r.json' }), false)
})

test('a request body for a JSON API runs', () => {
  assert.equal(blocks('write', { path: 'artifacts/x/req.json', content: '{}' }), false)
})

test('a settings file the person says yes to runs', () => {
  let input
  let tool_call
  guard({ on: (name, fn) => (name === 'input' ? (input = fn) : (tool_call = fn)) })
  input({ source: 'interactive', text: 'yes, write subagents.json' })
  assert.equal(
    Boolean(tool_call({ toolName: 'write', input: { path: 'subagents.json', content: '{}' } }, { cwd })),
    false
  )
  input({ source: 'interactive', text: 'now save the results' })
  assert.equal(Boolean(tool_call({ toolName: 'write', input: { path: 'results.json', content: '{}' } }, { cwd })), true)
})

test('code that builds the JSON path before saving is blocked', () => {
  assert.equal(
    blocks('write', {
      path: 'check.js',
      content: "const out = path.join(root, 'sizes.json')\nfs.writeFileSync(out, data)"
    }),
    true
  )
})

test('a test file that saves a JSON fixture runs', () => {
  const content = "writeFileSync(join(dir, 'state.json'), JSON.stringify({ a: 1 }))"
  assert.equal(blocks('write', { path: '.pi/extensions/light-load/index.test.js', content }), false)
  assert.equal(blocks('write', { path: 'apps/realness/specs/sync/feeds.spec.js', content }), false)
})
