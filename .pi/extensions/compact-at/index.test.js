import { test } from 'node:test'
import assert from 'node:assert/strict'
import compact_at, { COMPACT_AT, should_compact } from './index.js'

test('compacts at 13 percent of the context window', () => {
  assert.equal(COMPACT_AT, 13)
  assert.equal(should_compact({ percent: 12.9 }), false)
  assert.equal(should_compact({ percent: 13 }), true)
  assert.equal(should_compact({ percent: null }), false)
  assert.equal(should_compact(undefined), false)
})

test('a run that ends past the mark compacts once until it finishes', () => {
  const handlers = {}
  compact_at({ on: (name, handler) => (handlers[name] = handler) })
  const calls = []
  const ctx = {
    getContextUsage: () => ({ percent: 20 }),
    compact: options => calls.push(options)
  }
  handlers.agent_end({}, ctx)
  handlers.agent_end({}, ctx)
  assert.equal(calls.length, 1)
  calls[0].onComplete()
  handlers.agent_end({}, ctx)
  assert.equal(calls.length, 2)
})

test('a run that ends under the mark leaves the context alone', () => {
  const handlers = {}
  compact_at({ on: (name, handler) => (handlers[name] = handler) })
  let called = false
  handlers.agent_end({}, { getContextUsage: () => ({ percent: 5 }), compact: () => (called = true) })
  assert.equal(called, false)
})
