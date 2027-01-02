#!/usr/bin/env node
import { writeFile as write_file } from 'node:fs/promises'
import { join } from 'node:path'
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { disk } from '#root/src/can/disk.js'
import { deployment_settings } from '#root/src/settings/environments.js'
import { sync_dir } from '#root/src/settings/output.js'
import { Window } from 'happy-dom'
import { item_html } from '#root/lib/items.js'
import { with_preview_styles } from '#root/src/files/preview-styles.js'
import {
  people,
  plan_person,
  pool,
  poster_file
} from '@/utils/poster-migration'

const REPORT = new URL(
  '../../../../../vault/Projects/chat-awareness/poster-migration.html',
  import.meta.url
).pathname

const args = process.argv.slice(2)
const REDO = '--redo='
const unknown = args.filter(
  arg => arg !== '--production' && arg !== '--write' && !arg.startsWith(REDO)
)
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)
if (process.env.TZ !== 'America/Los_Angeles')
  throw new Error(
    'run with TZ=America/Los_Angeles: folder names use Pacific time'
  )

const production = args.includes('--production')
const write = args.includes('--write')
/** Posters already in the vault whose copy is wrong, written again. */
const redo = new Set(
  args.filter(arg => arg.startsWith(REDO)).map(arg => arg.slice(REDO.length))
)
const dom = new Window()
globalThis.document = /** @type {any} */ (dom.document)
globalThis.DOMParser = /** @type {any} */ (dom.DOMParser)
globalThis.Node = /** @type {any} */ (dom.Node)
const storage = production
  ? create_gcs({
      bucket: deployment_settings('production').bucket,
      token: gcloud_token()
    })
  : disk(sync_dir())
const where = production ? 'production' : sync_dir()

const rows = []
const totals = {
  new: 0,
  present: 0,
  clash: 0,
  'no-thought': 0,
  missing: 0,
  orphan: 0,
  copied: 0,
  failed: 0
}

/**
 * @param {import('@/utils/poster-migration').Poster_Plan} poster
 * @param {Map<string, string>} errors
 */
const status_after = (poster, errors) => {
  if (!errors.has(poster.itemid)) return poster.status
  return errors.get(poster.itemid) ? 'failed' : 'copied'
}

/**
 * Copy one new poster into its person's vault, or replace a redo. The store
 * gzips a `.gz` key itself, so the body goes in as plain text.
 * @param {import('@/utils/poster-migration').Poster_Plan} poster
 * @returns {Promise<string>} the error, or empty when copied
 */
const copy = async poster => {
  try {
    const text = with_preview_styles(await poster_file(storage, poster))
    await storage.put(
      `people/${poster.person}/vault/${poster.path}.gz`,
      text,
      redo.has(poster.itemid) ? {} : { if_absent: true }
    )
    totals.copied++
    return ''
  } catch (error) {
    totals.failed++
    process.stdout.write(`failed ${poster.itemid}: ${error.message}\n`)
    return error.message
  }
}
for (const person of await people(storage)) {
  // eslint-disable-next-line no-await-in-loop -- one person at a time keeps the report in order
  const { posters, orphans, unknown: odd } = await plan_person(storage, person)
  const errors = new Map()
  if (write)
    // eslint-disable-next-line no-await-in-loop -- one person at a time keeps the report in order
    await pool(
      posters.filter(
        poster =>
          poster.status === 'new' ||
          (poster.status === 'present' && redo.has(poster.itemid))
      ),
      async poster => errors.set(poster.itemid, await copy(poster))
    )
  for (const poster of posters) {
    totals[poster.status]++
    if (poster.missing.length) totals.missing++
    process.stdout.write(
      `${poster.status} ${poster.itemid} -> ${poster.path}\n`
    )
    rows.push(
      item_html('poster-move', {
        itemid: poster.itemid,
        status: status_after(poster, errors),
        error: errors.get(poster.itemid) ?? '',
        path: poster.path ?? '',
        missing: poster.missing.join(' '),
        empty: poster.empty.join(' ')
      })
    )
  }
  for (const source of [...orphans, ...odd]) {
    totals.orphan += orphans.includes(source) ? 1 : 0
    rows.push(
      item_html('poster-skip', {
        person,
        source,
        status: orphans.includes(source) ? 'orphan' : 'unknown'
      })
    )
  }
}

const summary = item_html('poster-migration', {
  store: where,
  run: new Date().toISOString(),
  mode: write ? 'write' : 'dry run',
  ...totals
})
await write_file(
  REPORT,
  `<h1>Poster migration: where each poster goes</h1>\n${summary}${rows.join('')}`
)
process.stdout.write(
  `${JSON.stringify(totals)}\n${write ? `wrote to ${where}` : 'dry run: nothing written to the store'}; report at ${join(REPORT)}\n`
)
