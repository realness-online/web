#!/usr/bin/env node
import { mkdir, rm, writeFile as write_file } from 'node:fs/promises'
import { join } from 'node:path'
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { store_of } from '#root/src/can/store.js'
import { state_dir } from '#root/src/files/client.js'
import { local_owner } from '#root/src/files/target.js'
import { trusted_sync } from '#root/src/files/two-way.js'
import { find_root } from '#root/src/harness/harness.js'
import { deployment_settings } from '#root/src/settings/environments.js'
import { out_path } from '#root/lib/output.js'

const args = process.argv.slice(2)
const unknown = args.filter(arg => !['--write', '--keep-deletes'].includes(arg))
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)

const write = args.includes('--write')
const keep_deletes = args.includes('--keep-deletes')
const root = find_root()
const phone = local_owner(root)
const { bucket } = deployment_settings('production')
const raw = create_gcs({ bucket, token: gcloud_token() })
const store = store_of(raw, { marks: true })
const muted = [
  ...(write ? [] : ['put']),
  ...(write && !keep_deletes ? [] : ['delete'])
]
const target = new Proxy(store, {
  get: (inner, name) =>
    muted.includes(String(name)) ? async () => {} : Reflect.get(inner, name)
})
const record = write
  ? join(state_dir(root), 'two-way.json')
  : out_path('trusted-sync/record.json')
if (record.startsWith(out_path(''))) await rm(record, { force: true })

const report = await trusted_sync({
  root,
  store: target,
  phone,
  record
})
process.stdout.write(
  `${write ? '' : 'dry run: '}Mac vault -> ${bucket} people/${phone}/vault/\n` +
    `${report.pushed.length} up, ${report.deleted.length} ${keep_deletes ? 'deletes held' : 'deleted'}, ${report.unchanged.length} same, ` +
    `${report.too_big.length} too big, ${report.postponed.length} postponed\n`
)
const by_folder = Map.groupBy(report.deleted, key =>
  key.split('/').slice(0, 2).join('/')
)
for (const [folder, keys] of [...by_folder].sort())
  process.stdout.write(`  delete ${keys.length} in ${folder}\n`)
const list = out_path('trusted-sync/deletes.txt')
await mkdir(out_path('trusted-sync'), { recursive: true })
await write_file(list, `${report.deleted.sort().join('\n')}\n`)
process.stdout.write(`every delete: ${list}\n`)
if (!write) process.stdout.write('add --write to apply\n')
