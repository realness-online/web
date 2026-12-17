import { test } from 'node:test'
import assert from 'node:assert/strict'
import commit_guard from './index.js'

const start = () => {
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  return {
    reply: text => handlers.message_end({ message: { role: 'assistant', content: [{ type: 'text', text }] } }),
    say: text => handlers.input({ source: 'interactive', text }),
    blocks: command => Boolean(handlers.tool_call({ toolName: 'bash', input: { command } }))
  }
}

test('a commit after continue is blocked', () => {
  const guard = start()
  guard.say('continue')
  assert.equal(guard.blocks('git add -A && git commit -m "Finish p4"'), true)
})

test('a push with -C is blocked', () => {
  const guard = start()
  guard.say('looks good')
  assert.equal(guard.blocks('git -C work/pi push origin main'), true)
})

test('a commit the person asks for runs', () => {
  const guard = start()
  guard.say('commit and push it')
  assert.equal(guard.blocks('git commit -m x && git push'), false)
})

test('a yes to an offered commit runs', () => {
  const guard = start()
  guard.reply('The fix passes. Should I commit it?')
  guard.say('yes')
  assert.equal(guard.blocks('git commit -m fix'), false)
})

test('a yes to another question does not allow a commit', () => {
  const guard = start()
  guard.reply('Should I build the timer gate next?')
  guard.say('yes')
  assert.equal(guard.blocks('git commit -m fix'), true)
})

test('reading git history runs', () => {
  const guard = start()
  guard.say('continue')
  assert.equal(guard.blocks('git log --oneline -5 && git status'), false)
})

test('the block message never tells the agent to offer a commit', () => {
  const guard = start()
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  handlers.input({ source: 'interactive', text: 'continue' })
  const result = handlers.tool_call({ toolName: 'bash', input: { command: 'git commit -m x' } })
  assert.equal(result.block, true)
  assert.match(result.reason, /only when the person asks/)
  assert.doesNotMatch(result.reason, /offer/i)
  assert.match(result.reason, /Do not mention commits/)
})
