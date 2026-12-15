import { it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync as exists_sync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { out_root } from '#root/src/settings/output.js'
import { stage_service } from '#root/tools/control/scripts/stage.js'

it('a staged service holds off the artifacts prune and carries the graph helper', async () => {
  const dir = await mkdtemp(join(out_root(), 'stage-spec-'))
  try {
    const stage = stage_service('sync', dir)
    assert.ok(exists_sync(join(stage, '.keep')))
    assert.ok(exists_sync(join(stage, 'src/can/can.js')))
    assert.ok(exists_sync(join(stage, 'server/sync/graph-helper/Cargo.lock')))
    assert.ok(!exists_sync(join(stage, 'server/sync/graph-helper/target')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
