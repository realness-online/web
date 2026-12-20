/**
 * One index pass, in its own process, so neither the session read nor the
 * graph rebuild shares pi's event loop.
 *
 *     node .pi/extensions/memory/settle.js [--full] [--json]
 *
 * `--json` prints the index result for a reader: `{ scanned, indexed, turns }`.
 * `--sessions-only` leaves the vault notes out.
 */
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { DB_PATH, indexSessions, indexVault } from './index-db.js'
import { is_actor } from '../../bin/lib/harness-settings.js'
import { write_activity } from 'realness/dashboard/activity'

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const args = process.argv.slice(2)
const result = await indexSessions({ path: DB_PATH, full: args.includes('--full') })
if (!args.includes('--sessions-only') && !is_actor()) await indexVault({ path: DB_PATH })
if (!is_actor() && result.indexed > 0) {
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    write_activity(root, db)
  } finally {
    db.close()
  }
}
if (args.includes('--json')) process.stdout.write(JSON.stringify(result))
