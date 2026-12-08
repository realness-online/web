import { test } from 'node:test'
import assert from 'node:assert/strict'
import compact_at, { should_compact } from './index.js'

const at = (tokens, window) => should_compact({ tokens, contextWindow: window })

test('a 1 million token window compacts at 130 thousand tokens, 13 percent', () => {
  assert.equal(at(129_999, 1_000_000), false)
  assert.equal(at(130_000, 1_000_000), true)
})

test('a 200 thousand token window also compacts at 130 thousand tokens', () => {
  assert.equal(at(26_000, 200_000), false)
  assert.equal(at(130_000, 200_000), true)
})

test('a window too small for 130 thousand compacts at 70 percent of itself', () => {
  assert.equal(at(17_000, 128_000), false)
  assert.equal(at(89_599, 128_000), false)
  assert.equal(at(89_600, 128_000), true)
})

test('unknown usage leaves the context alone', () => {
  assert.equal(at(null, 200_000), false)
  assert.equal(should_compact(undefined), false)
})

test('a run that ends past the mark compacts once until it finishes', () => {
  const handlers = {}
  compact_at({ on: (name, handler) => (handlers[name] = handler) })
  const calls = []
  const ctx = {
    getContextUsage: () => ({ tokens: 200_000, contextWindow: 1_000_000 }),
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
  handlers.agent_end(
    {},
    { getContextUsage: () => ({ tokens: 50_000, contextWindow: 1_000_000 }), compact: () => (called = true) }
  )
  assert.equal(called, false)
})
