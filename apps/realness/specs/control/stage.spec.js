import { it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync as exists_sync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { join } from 'node:path'
import { out_root } from '#root/src/settings/output.js'
import {
  graph_hash,
  stage_graph,
  stage_service
} from '#root/tools/control/scripts/stage.js'

const HELPER = 'server/sync/graph-helper/target/release/sync-graph-helper'

it('a staged service holds off the artifacts prune and builds no Rust', async () => {
  const dir = await mkdtemp(join(out_root(), 'stage-spec-'))
  try {
    const stage = stage_service('sync', dir)
    assert.ok(exists_sync(join(stage, '.keep')))
    assert.ok(exists_sync(join(stage, 'src/can/can.js')))
    assert.ok(!exists_sync(join(stage, 'server/sync/graph-helper/Cargo.lock')))
    const dockerfile = await read_file(join(stage, 'Dockerfile'), 'utf8')
    assert.doesNotMatch(dockerfile, /rust|cargo/)
    assert.match(dockerfile, new RegExp(`RUN /app/${HELPER} < /dev/null`))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('the Linux graph helper is reused while its source hash holds', async () => {
  const dir = await mkdtemp(join(out_root(), 'stage-spec-'))
  try {
    const cached = join(dir, 'graph-linux', graph_hash())
    await mkdir(cached, { recursive: true })
    await write_file(join(cached, 'sync-graph-helper'), 'built once')
    const stage = join(dir, 'sync-deploy')
    stage_graph(stage, dir)
    assert.equal(await read_file(join(stage, HELPER), 'utf8'), 'built once')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
