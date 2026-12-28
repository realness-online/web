import { machine } from './machine.js'

/** A loop's states and the moves between them. */
export const LOOP = machine({
  starting: ['running', 'failed'],
  running: ['stopped', 'failed'],
  failed: [],
  stopped: []
})
