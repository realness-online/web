import { test } from 'node:test'
import assert from 'node:assert/strict'
import timer_guard from './index.js'

const handlers = {}
timer_guard({ on: (name, fn) => (handlers[name] = fn) })
const blocks = command => Boolean(handlers.tool_call({ toolName: 'bash', input: { command } }))

test('a fixed sleep before a health check is blocked', () => {
  assert.equal(blocks('npm run start & sleep 5; curl -s localhost:8787/health'), true)
})

test('a polling loop on a local server is blocked', () => {
  assert.equal(blocks('for i in $(seq 1 60); do curl -s localhost:18080 && break; sleep 5; done'), true)
})

test('a sleep inside a nested shell is blocked', () => {
  assert.equal(blocks("limactl shell fc-local bash -c 'pkill -f halo; sleep 3'"), true)
})

test('polling a DNS change runs', () => {
  assert.equal(blocks('until dig +short NS realness.online | grep -q cloudflare; do sleep 30; done'), false)
})

test('waiting on a signal runs', () => {
  assert.equal(blocks('curl --retry 30 --retry-connrefused --retry-delay 0 localhost:8787/health'), false)
})

test('searching for the word sleep runs', () => {
  assert.equal(blocks('rg -n "sleep" src'), false)
})
