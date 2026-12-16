#!/usr/bin/env node
/**
 * s7: bring old sessions down to size. Open sessions keep their signatures;
 * closed ones drop them and shrink read images, as the after-turn pass does
 * for new turns.
 *
 *   node .pi/bin/sessions/small.js [folder] [--month YYYY-MM] [--dry-run]
 */
import { readdirSync as list, readFileSync as read, statSync as stat } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync as gunzip } from 'node:zlib'
import { drop_file, drop_text } from './signatures.js'
import { shrink_file, shrink_text } from './thumbs.js'

const args = process.argv.slice(2)
const dry_run = args.includes('--dry-run')
const month_at = args.indexOf('--month')
const month = month_at >= 0 ? args[month_at + 1] : null
const folder =
  args.find((arg, at) => !arg.startsWith('--') && (month_at < 0 || at !== month_at + 1)) ?? 'vault/Sessions'

const run = async () => {
  const names = list(folder).filter(name => name.endsWith('.html.gz') && (!month || name.startsWith(month)))
  const tally = { changed: 0, unchanged: 0, live: 0, failed: [] }
  for (const name of names) {
    const path = join(folder, name)
    if (dry_run) {
      try {
        const text = gunzip(read(path)).toString('utf8')
        const small = drop_text(await shrink_text(text))
        if (small === text) tally.unchanged += 1
        else tally.changed += 1
      } catch (error) {
        tally.failed.push(`${name}: ${error.message.split('\n')[0]}`)
      }
      continue
    }
    try {
      const before = stat(path).size
      await shrink_file(path)
      await drop_file(path)
      if (stat(path).size < before) tally.changed += 1
      else tally.unchanged += 1
    } catch (error) {
      if (/live writer/.test(error.message)) tally.live += 1
      else tally.failed.push(`${name}: ${error.message.split('\n')[0]}`)
    }
  }
  console.log(
    `${dry_run ? 'dry run: ' : ''}${names.length} sessions: ${tally.changed} changed, ${tally.unchanged} unchanged, ${tally.live} live, ${tally.failed.length} failed`
  )
  for (const line of tally.failed) console.log(`failed: ${line}`)
  if (tally.failed.length) process.exit(1)
}

if (process.argv[1] === import.meta.filename) await run()
