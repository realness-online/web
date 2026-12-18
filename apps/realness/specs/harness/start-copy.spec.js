/**
 * A first recovery writes the start page into a state folder that does not
 * exist yet.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { it } from 'node:test'
import {
  read_start_copy,
  write_start_copy
} from '#root/src/harness/start-copy.js'

it('the start page makes its state folder on a fresh actor', async () => {
  const directory = new URL(
    `../../../../artifacts/realness/start-copy-${randomUUID()}/`,
    import.meta.url
  ).pathname
  const root = join(directory, 'actor')
  const state = join(root, '.pi/agent/state')
  try {
    await mkdir(root, { recursive: true })
    await write_start_copy(root, state, new Map([['package.json', 'v1']]))
    assert.deepEqual(
      [...(await read_start_copy(state))],
      [['package.json', 'v1']]
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
