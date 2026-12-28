import assert from 'node:assert/strict'
import { it } from 'node:test'
import { machine } from '../../lib/machine.js'

const door = machine({ open: ['shut'], shut: ['open', 'locked'], locked: [] })

it('names each state', () => {
  assert.deepEqual(door.states, {
    open: 'open',
    shut: 'shut',
    locked: 'locked'
  })
})

it('takes an allowed move', () => {
  assert.equal(door.move('shut', 'locked'), 'locked')
})

it('lets a state stay as it is', () => {
  assert.equal(door.move('open', 'open'), 'open')
})

it('refuses a move the list does not allow', () => {
  assert.throws(
    () => door.move('locked', 'open'),
    /No move from locked to open/
  )
  assert.throws(() => door.move('gone', 'open'), /No move from gone to open/)
})

it('knows its own states', () => {
  assert.equal(door.is('open'), true)
  assert.equal(door.is('toString'), false)
  assert.equal(door.is(3), false)
})
