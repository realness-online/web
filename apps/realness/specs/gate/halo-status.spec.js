import assert from 'node:assert/strict'
import { it } from 'node:test'
import { HALO_STEP, explain_halo } from '../../src/gate/halo-status.js'

const since = '2026-12-28T16:00:00.000Z'

it('a parked halo reads as sleeping, whatever the step file last said', () => {
  const text = explain_halo(
    { state: 'up', doing: 'answering', since },
    { parked: true }
  )
  assert.match(text, /The halo is sleeping/)
})

it('an awake halo that does not answer reads as not answering', () => {
  const text = explain_halo(
    { state: 'up', doing: 'answering', since },
    { parked: false }
  )
  assert.match(text, /not answering/)
})

it('the step file holds only the steps the launcher writes', () => {
  assert.deepEqual(Object.keys(HALO_STEP.states), [
    'starting',
    'up',
    'failed',
    'stopped'
  ])
})
