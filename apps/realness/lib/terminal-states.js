import { machine } from './machine.js'

/** The terminal pane's connection states and the moves between them. */
export const TERMINAL = machine({
  idle: ['mounting', 'connecting'],
  mounting: ['connecting', 'failed', 'idle'],
  connecting: ['open', 'failed', 'idle'],
  open: ['connecting', 'failed', 'idle'],
  failed: ['mounting', 'connecting', 'idle']
})
