import { test } from 'node:test'
import assert from 'node:assert/strict'
import mjs_guard from './index.js'

const start = () => {
  const handlers = {}
  mjs_guard({ on: (name, fn) => (handlers[name] = fn) })
  return {
    say: text => handlers.input({ source: 'interactive', text }),
    blocks: (toolName, input) => Boolean(handlers.tool_call({ toolName, input }))
  }
}

test('writing a .mjs script is blocked', () => {
  assert.equal(start().blocks('write', { path: 'work/x/fix.mjs', content: 'console.log(1)' }), true)
})

test('editing a .mjs script is blocked', () => {
  assert.equal(start().blocks('edit', { path: '.pi/bin/old.mjs', edits: [] }), true)
})

test('creating a .mjs script from bash is blocked', () => {
  assert.equal(start().blocks('bash', { command: "cat > artifacts/tmp/probe.mjs <<'EOF'\nconsole.log(1)\nEOF" }), true)
})

test('renaming a script to .mjs is blocked', () => {
  assert.equal(start().blocks('bash', { command: 'mv script.js script.mjs' }), true)
})

test('renaming a .mjs script to .js runs', () => {
  assert.equal(start().blocks('bash', { command: 'mv a/edit.mjs a/edit.js; node a/edit.js' }), false)
  assert.equal(start().blocks('bash', { command: 'git mv run.mjs run.js && node run.js' }), false)
})

test('copying a script to .mjs is blocked', () => {
  assert.equal(start().blocks('bash', { command: 'cp a.js "b.mjs" && node b.mjs' }), true)
})

test('a .js script runs', () => {
  assert.equal(start().blocks('write', { path: 'work/x/fix.js', content: 'console.log(1)' }), false)
})

test('running an existing .mjs script runs', () => {
  assert.equal(start().blocks('bash', { command: 'node old.mjs' }), false)
})

test('the ask lasts one message', () => {
  const guard = start()
  guard.say('rename it to .mjs for me')
  assert.equal(guard.blocks('write', { path: 'a.mjs', content: '' }), false)
  guard.say('now write the test')
  assert.equal(guard.blocks('write', { path: 'b.mjs', content: '' }), true)
})
