/**
 * One sync check, in its own process, so its file reads and pulls never share
 * pi's event loop. Prints one JSON line per event: `{ start }`, then `{ line }`.
 */
import { turn_at } from 'realness/files/sync-check'

const say = (/** @type {object} */ event) => process.stdout.write(`${JSON.stringify(event)}\n`)

say({ line: await turn_at({ on_start: folders => say({ start: folders }) }) })
