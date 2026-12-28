import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { harness_root } from 'realness/harness/settings'
import plan_guard, { NUDGE } from './index.js'

const start = () => {
  const handlers = {}
  plan_guard({ on: (name, fn) => (handlers[name] = fn) })
  return {
    say: (text, source = 'interactive') => handlers.input({ source, text }),
    call: (toolName, input, ctx) => handlers.tool_call({ toolName, input }, ctx),
    settle: (outcome = 'completed') => handlers.agent_before_settle({ outcome, entries: [] })
  }
}

const plan = 'vault/Projects/harness-optimization/index.md'

test('reading a plan before the projects skill is blocked', () => {
  const guard = start()
  guard.say('what is in the plan')
  assert.equal(guard.call('read', { path: plan })?.block, true)
  assert.equal(guard.call('edit', { path: 'orgs/+realness/Projects/x.md' })?.block, true)
})

test('reading the skill first lets the plan through', () => {
  const guard = start()
  guard.say('what is in the plan')
  assert.equal(
    guard.call('read', {
      path: join(harness_root(), '.pi/skills/projects/SKILL.md')
    }),
    undefined
  )
  assert.equal(guard.call('read', { path: plan }), undefined)
  assert.equal(guard.settle(), undefined)
})

test('a /projects prompt that carries the skill counts as loaded', () => {
  const guard = start()
  guard.say('<skill name="projects" location="/r/.pi/skills/projects/SKILL.md">...</skill> harness')
  assert.equal(guard.call('read', { path: plan }), undefined)
})

test('a plan ask answered without the skill is sent back once', () => {
  const guard = start()
  guard.say('what does this mean for the plan')
  const result = guard.settle()
  assert.equal(result.continue, true)
  assert.equal(result.entries.at(-1).content, NUDGE)
  assert.equal(guard.settle(), undefined)
})

test('a message with no plan settles untouched', () => {
  const guard = start()
  guard.say('fix the footer')
  assert.equal(guard.settle(), undefined)
  assert.equal(guard.call('read', { path: 'apps/realness/src/app.js' }), undefined)
})

test('an aborted run and extension input are left alone', () => {
  const guard = start()
  guard.say('what is in the plan')
  assert.equal(guard.settle('aborted'), undefined)
  guard.say('continue', 'extension')
  assert.equal(guard.settle()?.continue, true)
})

test('load words and /skill:projects count as loaded; prewalk turns them into the skill', () => {
  for (const text of ['load the project', 'follow protocal. load the plan!!!', '/skill:projects blog']) {
    const guard = start()
    guard.say(text)
    assert.equal(guard.call('read', { path: plan }), undefined, text)
  }
})

test('a skill already in the chat history counts as loaded after a reload', () => {
  const guard = start()
  const message = {
    role: 'user',
    content: [{ type: 'text', text: '<skill name="projects" location="/r/SKILL.md">...</skill>' }]
  }
  const ctx = { sessionManager: { getBranch: () => [{ message }] } }
  assert.equal(guard.call('edit', { path: plan }, ctx), undefined)
  assert.equal(guard.call('read', { path: plan }, { sessionManager: { getBranch: () => [] } })?.block ?? false, false)
})

test('a plan with no skill in history stays blocked', () => {
  const ctx = { sessionManager: { getBranch: () => [{ message: { role: 'user', content: 'edit the plan' } }] } }
  assert.equal(start().call('edit', { path: plan }, ctx)?.block, true)
})
