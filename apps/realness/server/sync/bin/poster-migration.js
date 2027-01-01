#!/usr/bin/env node
import { writeFile as write_file } from 'node:fs/promises'
import { join } from 'node:path'
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { disk } from '#root/src/can/disk.js'
import { deployment_settings } from '#root/src/settings/environments.js'
import { sync_dir } from '#root/src/settings/output.js'
import { item_html } from '#root/lib/items.js'
import { people, plan_person } from '@/utils/poster-migration'

const REPORT = new URL(
  '../../../../../vault/Projects/chat-awareness/poster-migration.html',
  import.meta.url
).pathname

const args = process.argv.slice(2)
const unknown = args.filter(arg => arg !== '--production')
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)
if (process.env.TZ !== 'America/Los_Angeles')
  throw new Error(
    'run with TZ=America/Los_Angeles: folder names use Pacific time'
  )

const production = args.includes('--production')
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
  orphan: 0
}
for (const person of await people(storage)) {
  // eslint-disable-next-line no-await-in-loop -- one person at a time keeps the report in order
  const { posters, orphans, unknown: odd } = await plan_person(storage, person)
  for (const poster of posters) {
    totals[poster.status]++
    if (poster.missing.length) totals.missing++
    process.stdout.write(
      `${poster.status} ${poster.itemid} -> ${poster.path}\n`
    )
    rows.push(
      item_html('poster-move', {
        itemid: poster.itemid,
        status: poster.status,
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
  mode: 'dry run',
  ...totals
})
await write_file(
  REPORT,
  `<h1>Poster migration: where each poster goes</h1>\n${summary}${rows.join('')}`
)
process.stdout.write(
  `${JSON.stringify(totals)}\ndry run: nothing written to the store; report at ${join(REPORT)}\n`
)
