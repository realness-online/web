/**
 * k3: a return that stops on a server error keeps what it already sent, so
 * the next return sends only what is left.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it } from 'node:test'
import { return_files } from '#root/src/harness/return.js'
import { write_start_copy } from '#root/src/harness/start-copy.js'

it('a return that fails partway does not send its earlier files again', async () => {
  const directory = new URL(
    `../../../../artifacts/realness/actor-return-${randomUUID()}/`,
    import.meta.url
  ).pathname
  const root = join(directory, 'actor')
  const state = join(directory, 'actor-state')
  try {
    await mkdir(join(root, 'vault/Projects'), { recursive: true })
    await mkdir(state, { recursive: true })
    await writeFile(join(root, 'vault/Projects/a.md'), 'old\n')
    await writeFile(join(root, 'vault/Projects/b.md'), 'old\n')
    await write_start_copy(root, state)
    await writeFile(join(root, 'vault/Projects/a.md'), 'new\n')
    await writeFile(join(root, 'vault/Projects/b.md'), 'new\n')
    /** @type {string[]} */
    const sent = []
    const failing = {
      hand_back: async path => {
        if (path.endsWith('b.md'))
          throw Object.assign(new Error('server error'), { status: 500 })
        sent.push(path)
      }
    }
    await assert.rejects(return_files({ root, state, store: failing }))
    const working = { hand_back: async path => void sent.push(path) }
    await return_files({ root, state, store: working })
    assert.deepEqual(sent, [
      'can://~/vault/Projects/a.md',
      'can://~/vault/Projects/b.md'
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
