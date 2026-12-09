/**
 * One clean pass over a session page, in its own process, so decompressing and
 * rewriting a large page never holds pi's event loop.
 *
 *     node .pi/extensions/session-clean/clean.js <session page>
 */
import { clean_file, known_secrets } from '../../bin/sessions/share-clean.js'
import { harness_root } from '../../bin/lib/harness-settings.js'

const file = process.argv[2]
const root = process.argv[3]
if (!file?.endsWith('.gz')) process.exit(0)
clean_file(file, { secrets: known_secrets(root ?? harness_root() ?? process.cwd()) })
