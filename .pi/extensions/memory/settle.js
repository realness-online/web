/**
 * One index pass, in its own process, so neither the session read nor the
 * graph rebuild shares pi's event loop.
 *
 *     node .pi/extensions/memory/settle.js [--full] [--json]
 *
 * `--json` prints the index result for a reader: `{ scanned, indexed, turns }`.
 * `--sessions-only` leaves the vault notes out.
 */
import { existsSync } from 'node:fs'
import { DB_PATH, indexSessions, indexVault } from './index-db.js'

const args = process.argv.slice(2)
const result = await indexSessions({ path: DB_PATH, full: args.includes('--full') })
if (!args.includes('--sessions-only') && !existsSync('/etc/realness/started')) await indexVault({ path: DB_PATH })
if (args.includes('--json')) process.stdout.write(JSON.stringify(result))
