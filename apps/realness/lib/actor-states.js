import { machine } from './machine.js'

/** An actor's states and the moves between them. */
export const ACTOR = machine({
  running: ['idle', 'stopped'],
  idle: ['running', 'stopped'],
  stopped: ['running'],
  incomplete: []
})
