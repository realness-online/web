#!/usr/bin/env node
import { create_gcs, gcloud_token } from '#root/src/can/gcs.js'
import { itemid_mapped } from '#root/src/can/itemids.js'
import { store_of } from '#root/src/can/store.js'
import { deployment_settings } from '#root/src/settings/environments.js'

const { bucket } = deployment_settings('production')
const store = itemid_mapped(
  store_of(create_gcs({ bucket, token: gcloud_token() }))
)
const { folders } = await store.list('people/')
/* eslint-disable no-await-in-loop -- one person at a time keeps memory flat */
for (const folder of folders) {
  const person = folder.replace(/\/$/, '')
  console.info(`${person}: ${await store.rebuild_itemids(person)} itemids`)
}
/* eslint-enable no-await-in-loop */
