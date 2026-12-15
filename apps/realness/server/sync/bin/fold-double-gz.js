#! /usr/bin/env node
import { fold_double_gz } from '#root/src/can/double-gz.js'
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { deployment_settings } from '#root/src/settings/environments.js'

const args = process.argv.slice(2)
const unknown = args.filter(arg => arg !== '--write')
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)

const write = args.includes('--write')
const { bucket } = deployment_settings('production')
const storage = create_gcs({ bucket, token: await gcloud_token() })
const result = await fold_double_gz(storage, { write })

for (const kind of ['merged', 'renamed', 'kept'])
  for (const source of result[kind]) process.stdout.write(`${kind} ${source}\n`)
process.stdout.write(
  `${result.same.length} same, ${result.merged.length} merged, ${result.renamed.length} renamed, ${result.kept.length} kept\n`
)
process.stdout.write(
  write
    ? `folded ${result.done}\n`
    : 'dry run: nothing written; add --write to fold\n'
)
