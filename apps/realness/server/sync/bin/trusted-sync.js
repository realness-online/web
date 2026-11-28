#!/usr/bin/env node
import { mkdir, rm, writeFile as write_file } from 'node:fs/promises'
import { join } from 'node:path'
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { state_dir } from '#root/src/files/client.js'
import { local_owner } from '#root/src/files/target.js'
import { trusted_sync } from '#root/src/files/two-way.js'
import { find_root } from '#root/src/harness/harness.js'
import { deployment_settings } from '#root/src/settings/environments.js'
import { out_path } from '#root/lib/output.js'

const args = process.argv.slice(2)
const unknown = args.filter(arg => !['--write', '--production'].includes(arg))
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)

const write = args.includes('--write')
const production = args.includes('--production')
const root = find_root()
const phone = local_owner(root)
const { bucket } = deployment_settings('production')
const raw = production
  ? create_gcs({ bucket, token: gcloud_token() })
  : disk(out_path('practice-copy'))
const store = store_of(raw, { marks: true })
const dry = new Proxy(store, {
  get: (target, name) =>
    name === 'put' || name === 'delete'
      ? async () => {}
      : Reflect.get(target, name)
})
const record =
  production && write
    ? join(state_dir(root), 'two-way.json')
    : out_path('trusted-sync/record.json')
if (record.startsWith(out_path(''))) await rm(record, { force: true })

const report = await trusted_sync({
  root,
  store: write ? store : dry,
  phone,
  record
})
const where = production ? bucket : 'practice copy'
process.stdout.write(
  `${write ? '' : 'dry run: '}Mac vault -> ${where} people/${phone}/vault/\n` +
    `${report.pushed.length} up, ${report.deleted.length} deleted, ${report.unchanged.length} same, ` +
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
