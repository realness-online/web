import { test } from 'node:test'
import assert from 'node:assert/strict'
import guard, { blocked_by } from './index.js'

const setup = () => {
  const handlers = {}
  guard({
    on: (name, fn) => {
      handlers[name] = fn
    }
  })
  return (toolName, input) => handlers.tool_call({ toolName, input })
}

test('the local stack is blocked', () => {
  for (const command of ['npm run local', 'npm local', 'cd apps/realness && npm run local -- --stop'])
    assert.ok(blocked_by(command), command)
})

test('tests, checks, and builds pass', () => {
  for (const command of [
    'npm run check',
    'npm test',
    'node --test specs/command/local.spec.js',
    'npm run type:backend',
    'cargo build --release',
    'node .pi/bin/harness/local.js',
    'npm run dev:frontend',
    'npm run deploy:sync',
    'ls'
  ])
    assert.equal(blocked_by(command), null, command)
})

test('a blocked bash call returns a reason; other tools pass', () => {
  const call = setup()
  const result = call('bash', { command: 'npm run local' })
  assert.equal(result.block, true)
  assert.match(result.reason, /Scott runs the local stack/)
  assert.match(result.reason, /Why: /)
  assert.equal(call('read', { path: 'npm run local' }), undefined)
})
