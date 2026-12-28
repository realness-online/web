import assert from 'node:assert/strict'
import { it } from 'node:test'
import { LOOP } from '../../lib/loop-states.js'

const { starting, running, failed, stopped } = LOOP.states

it('a starting loop runs or fails', () => {
  assert.equal(LOOP.move(starting, running), running)
  assert.equal(LOOP.move(starting, failed), failed)
})

it('a running loop stops, or fails when its start step throws late', () => {
  assert.equal(LOOP.move(running, stopped), stopped)
  assert.equal(LOOP.move(running, failed), failed)
})

it('a stopped or failed loop stays where it is', () => {
  for (const from of [stopped, failed])
    for (const to of [starting, running])
      assert.throws(() => LOOP.move(from, to))
})
