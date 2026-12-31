import { test } from 'node:test'
import assert from 'node:assert/strict'
import commit_guard, { TALK_NUDGE } from './index.js'

const start = () => {
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  return {
    reply: text => handlers.message_end({ message: { role: 'assistant', content: [{ type: 'text', text }] } }),
    say: text => handlers.input({ source: 'interactive', text }),
    settle: () => handlers.agent_before_settle({ outcome: 'completed', entries: [] }),
    blocks: async command => Boolean(await handlers.tool_call({ toolName: 'bash', input: { command } }, {}))
  }
}

test('a commit after continue is blocked', async () => {
  const guard = start()
  guard.say('continue')
  assert.equal(await guard.blocks('git add -A && git commit -m "Finish p4"'), true)
})

test('a push with -C is blocked', async () => {
  const guard = start()
  guard.say('looks good')
  assert.equal(await guard.blocks('git -C work/pi push origin main'), true)
})

test('a commit the person asks for runs', async () => {
  const guard = start()
  guard.say('commit and push it')
  assert.equal(await guard.blocks('git commit -m x && git push'), false)
})

test('a yes to an offered commit runs', async () => {
  const guard = start()
  guard.reply('The fix passes. Should I commit it?')
  guard.say('yes')
  assert.equal(await guard.blocks('git commit -m fix'), false)
})

test('a yes to another question does not allow a commit', async () => {
  const guard = start()
  guard.reply('Should I build the timer gate next?')
  guard.say('yes')
  assert.equal(await guard.blocks('git commit -m fix'), true)
})

test('reading git history runs', async () => {
  const guard = start()
  guard.say('continue')
  assert.equal(await guard.blocks('git log --oneline -5 && git status'), false)
})

test('the block message never tells the agent to offer a commit', async () => {
  const guard = start()
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  handlers.input({ source: 'interactive', text: 'continue' })
  const result = await handlers.tool_call({ toolName: 'bash', input: { command: 'git commit -m x' } }, {})
  assert.equal(result.block, true)
  assert.match(result.reason, /only when the person asks/)
  assert.doesNotMatch(result.reason, /offer/i)
  assert.match(result.reason, /Do not mention commits/)
})

/** Scott's messages before the 8 commit blocks in saved chats, Dec 22 to 27. */
const ASKED = [
  "okay let's check in and then try each of these to see",
  "okay but let's check in where we are first so we can throw this away easily",
  "this is magical. okay. I'm happy as a clam. lets check this in",
  'we should check in our progress of course'
]
const UNASKED = [
  'lets fix',
  'yes lets fix',
  'p1 is complete',
  'which would also change title from thoughts to posters clicking header again removes posters view'
]

test('Scott asking to check in allows the commit', async () => {
  for (const text of ASKED) {
    const guard = start()
    guard.say(text)
    assert.equal(await guard.blocks('git commit -m x'), false, text)
  }
})

test('work messages that never ask for a commit stay blocked', async () => {
  for (const text of UNASKED) {
    const guard = start()
    guard.say(text)
    assert.equal(await guard.blocks('git commit -m x'), true, text)
  }
})

/** @param {number} probability */
const jev = probability => ({
  modelRegistry: {
    getAvailableOfType: async () => [{ id: 'typesafe/jev-latest' }],
    classify: async () => ({ stopReason: 'stop', answers: { commit: { probability } } })
  }
})

test('Jev opens the guard for a commit asked in other words', async () => {
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  handlers.input({ source: 'interactive', text: 'okay, and capture our gains' })
  const call = { toolName: 'bash', input: { command: 'git commit -m x' } }
  assert.equal(await handlers.tool_call(call, jev(0.9)), undefined)
  handlers.input({ source: 'interactive', text: 'lets fix' })
  assert.equal(await handlers.tool_call(call, jev(0.1)), undefined)
})

test('Jev saying no keeps the guard closed', async () => {
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  handlers.input({ source: 'interactive', text: 'lets fix' })
  const call = { toolName: 'bash', input: { command: 'git commit -m x' } }
  assert.equal((await handlers.tool_call(call, jev(0.1)))?.block, true)
  assert.equal((await handlers.tool_call(call, {}))?.block, true)
})

test('a commit ask holds for later messages', async () => {
  const guard = start()
  guard.say('commit it')
  guard.say('now fix the header')
  guard.say('continue')
  guard.say('looks good')
  guard.say('next')
  assert.equal(await guard.blocks('git commit -m later'), false)
})

test('Jev reads recent messages before it blocks', async () => {
  const handlers = {}
  commit_guard({ on: (name, fn) => (handlers[name] = fn) })
  let seen = ''
  const registry = {
    getAvailableOfType: async () => [{ id: 'jev' }],
    classify: async (_m, { state }) => {
      seen = state.message
      return { stopReason: 'stop', answers: { commit: { probability: 0.9 } } }
    }
  }
  handlers.input({ source: 'interactive', text: 'lock in what we have' })
  handlers.input({ source: 'interactive', text: 'continue' })
  const result = await handlers.tool_call(
    { toolName: 'bash', input: { command: 'git commit -m x' } },
    { modelRegistry: registry }
  )
  assert.equal(result, undefined)
  assert.match(seen, /lock in what we have/)
})

test('any answer to a commit question that is not a no allows the commit', async () => {
  const guard = start()
  guard.reply('1. May I commit only my files, with this message?\n2. What happens to the other work?')
  guard.say('everything')
  assert.equal(await guard.blocks('git commit -m "One state list per halo machine"'), false)
})

test('a no to a commit question keeps the guard closed', async () => {
  const guard = start()
  guard.reply('May I commit my files?')
  guard.say('not yet, fix the specs first')
  assert.equal(await guard.blocks('git commit -m fix'), true)
})

test('a reply that raises commit status unasked is sent back once', () => {
  const guard = start()
  guard.say('the stacked posters look off on phones')
  guard.reply('- The stacked posters work.\n- Not committed or deployed yet.')
  assert.equal(guard.settle()?.entries[0].content, TALK_NUDGE)
  assert.equal(guard.settle(), undefined)
})

test('commit status that a ship or build needs settles untouched', () => {
  const guard = start()
  guard.say('we need to rebuild our custom pi')
  guard.reply('The fork has uncommitted work, so the build would miss it.')
  assert.equal(guard.settle(), undefined)
})

test('commit talk after Scott asks about commits settles untouched', () => {
  const guard = start()
  guard.say('did you commit that?')
  guard.reply('Not committed yet.')
  assert.equal(guard.settle(), undefined)
})
