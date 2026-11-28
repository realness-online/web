#!/usr/bin/env node
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { disk } from '#root/src/can/disk.js'
import { deployment_settings } from '#root/src/settings/environments.js'
import { out_path } from '#root/lib/output.js'
import { practice_copy } from '#root/src/sync/practice-copy.js'

const args = process.argv.slice(2)
const unknown = args.filter(arg => arg !== '--write')
if (unknown.length) throw new Error(`unknown arguments: ${unknown.join(', ')}`)

const to = out_path('practice-copy')
const { bucket } = deployment_settings('production')
const write = args.includes('--write')
const result = await practice_copy(
  create_gcs({ bucket, token: gcloud_token() }),
  disk(to),
  { write }
)
process.stdout.write(
  `${bucket} -> ${to}\ncloud holds ${result.cloud} files, practice copy holds ${result.copy}\n`
)
process.stdout.write(
  write
    ? `copied ${result.copied}\n`
    : `dry run: nothing written; add --write to copy ${result.copies} files\n`
)
