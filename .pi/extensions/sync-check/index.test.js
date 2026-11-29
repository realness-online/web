import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sync_check as wire } from './index.js'

const harness = turn => {
  const handlers = {}
  wire({ on: (name, handler) => (handlers[name] = handler) }, { turn })
  return handlers
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('a slow check never holds the turn', async () => {
  const handlers = harness(() => new Promise(() => {}))
  assert.equal(await handlers.before_agent_start({ messageType: 'user' }), undefined)
})

test('a change starts the next turn with one line', async () => {
  const handlers = harness(async () => 'Sync: 2 arrived, 0 wait')
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  const out = await handlers.before_agent_start({ messageType: 'user' })
  assert.deepEqual(out.message, {
    customType: 'sync-check',
    content: 'Sync: 2 arrived, 0 wait',
    display: false
  })
})

test('the footer says when a sync starts, and it ends with a note', async () => {
  const seen = []
  const ui = {
    setStatus: (key, text) => seen.push(['status', text]),
    notify: (text, kind) => seen.push([kind, text])
  }
  const handlers = harness(async ({ on_start }) => {
    on_start(['vault/Projects', 'quarantine'])
    return 'Sync: 1 arrived, 0 wait'
  })
  await handlers.before_agent_start({ messageType: 'user' }, { hasUI: true, ui })
  await settle()
  assert.deepEqual(seen, [
    ['status', 'Sync: pulling Projects, quarantine'],
    ['status', undefined],
    ['info', 'Sync: 1 arrived, 0 wait']
  ])
})

test('no change adds nothing to the turn', async () => {
  const handlers = harness(async () => null)
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  assert.equal(await handlers.before_agent_start({ messageType: 'user' }), undefined)
})

test('one check runs at a time', async () => {
  let calls = 0
  const handlers = harness(() => ((calls += 1), new Promise(() => {})))
  await handlers.before_agent_start({ messageType: 'user' })
  await handlers.before_agent_start({ messageType: 'user' })
  assert.equal(calls, 1)
})

test('a failed check says so on the next turn', async () => {
  const handlers = harness(async () => {
    throw new Error('offline')
  })
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  const out = await handlers.before_agent_start({ messageType: 'user' })
  assert.equal(out.message.content, 'Sync failed: offline')
})

test('a settled turn uploads once, and a second waits for the first', async () => {
  let calls = 0
  let finish
  const handlers = {}
  wire(
    { on: (name, handler) => (handlers[name] = handler) },
    {
      turn: async () => null,
      upload: () => {
        calls += 1
        return new Promise(resolve => (finish = resolve))
      }
    }
  )
  await handlers.agent_settled()
  await handlers.agent_settled()
  assert.equal(calls, 1)
  finish()
  await settle()
  await handlers.agent_settled()
  assert.equal(calls, 2)
})
