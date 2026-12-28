import assert from 'node:assert/strict'
import { it } from 'node:test'
import { ACTOR } from '../../lib/actor-states.js'

const { running, idle, stopped, incomplete } = ACTOR.states

it('a running actor idles in memory or on disk', () => {
  assert.equal(ACTOR.move(running, idle), idle)
  assert.equal(ACTOR.move(running, stopped), stopped)
})

it('an idle actor wakes or drops to disk', () => {
  assert.equal(ACTOR.move(idle, running), running)
  assert.equal(ACTOR.move(idle, stopped), stopped)
})

it('a stopped actor only boots', () => {
  assert.equal(ACTOR.move(stopped, running), running)
  assert.throws(() => ACTOR.move(stopped, idle), /No move from stopped to idle/)
})

it('an incomplete actor goes nowhere', () => {
  for (const to of [running, idle, stopped])
    assert.throws(() => ACTOR.move(incomplete, to))
})
