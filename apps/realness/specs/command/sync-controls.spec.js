/**
 * s1: `realness sync pause`, `resume`, `bandwidth`, and `status` drive the
 * Mac's sync controls through the real command entry point.
 */
import assert from 'node:assert/strict'
import { existsSync as exists_sync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile as write_file } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { run } from '#root/src/command/command.js'
import { run_upload } from '#root/src/command/upload-command.js'

const scratch = resolve(
  import.meta.dirname,
  '../../../../artifacts/realness/sync-control-tests'
)

const harness = async t => {
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, 'h-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await write_file(
    join(root, 'package.json'),
    JSON.stringify({ realness: { plans: 'vault/plans' } })
  )
  await mkdir(join(root, '.pi'), { recursive: true })
  await write_file(
    join(root, '.pi/person.local.html'),
    '<a itemprop="telephone" href="tel:+14155551234">Scott</a>\n'
  )
  const state = join(root, '.pi/agent/state')
  await mkdir(state, { recursive: true })
  const output = []
  const stdout = { write: text => output.push(text) }
  const stderr = { write: text => output.push(text) }
  return { root, state, output, stdout, stderr }
}

const json_last = output => JSON.parse(output.at(-1))

const output = () => {
  let text = ''
  return {
    write: chunk => {
      text += chunk
    },
    text: () => text
  }
}

it('realness sync pause holds sync, upload, and door until resume', async t => {
  const { root, state, output, stdout, stderr } = await harness(t)
  const io = { root, state, stdout, stderr }
  assert.equal(await run(['sync', 'pause', '--json'], io), 0)
  assert.equal(exists_sync(join(state, 'sync-paused')), true)
  const target = async () => ({
    local: false,
    url: 'http://cloud.test',
    get_token: async () => {
      throw new Error('sync must not be reached')
    }
  })
  assert.equal(await run(['sync', '--json'], { ...io, target }), 0)
  assert.deepEqual(json_last(output).result, { paused: true })
  assert.equal(await run(['upload', '--json'], io), 0)
  assert.equal(json_last(output).paused, true)
  assert.equal(await run(['door'], io), 0)
  assert.match(output.at(-1), /sync paused/)
  assert.equal(await run(['sync', 'resume', '--json'], io), 0)
  assert.equal(exists_sync(join(state, 'sync-paused')), false)
  assert.equal(await run(['sync', 'pause', '--json'], io), 0)
  await run(['sync', 'resume', '--json'], io)
})

it('realness sync bandwidth sets, reports, and clears the limit', async t => {
  const { root, state, output, stdout, stderr } = await harness(t)
  const io = { root, state, stdout, stderr }
  assert.equal(await run(['sync', 'bandwidth', '512', '--json'], io), 0)
  assert.deepEqual(json_last(output).result, { kib: 512 })
  assert.equal(await run(['sync', 'status', '--json'], io), 0)
  assert.deepEqual(json_last(output).result, {
    paused: false,
    kib: 512,
    local_only: false
  })
  assert.equal(await run(['sync', 'bandwidth', 'off', '--json'], io), 0)
  assert.equal(json_last(output).result.kib, 0)
  assert.equal(await run(['sync', 'local-only', 'on', '--json'], io), 0)
  assert.equal(json_last(output).result.local_only, true)
  assert.equal(await run(['sync', 'local-only', 'off', '--json'], io), 0)
  assert.equal(json_last(output).result.local_only, false)
})

it('controls keep the .ignore and ## Syncs rules for declared folders', async t => {
  const { root, state, stdout, stderr } = await harness(t)
  const io = { root, state, stdout, stderr }
  await run(['sync', 'bandwidth', '1048576', '--json'], io)
  await mkdir(join(root, 'vault/.git'), { recursive: true })
  await mkdir(join(root, 'work/named'), { recursive: true })
  await mkdir(join(root, 'work/unused'), { recursive: true })
  await write_file(join(root, 'vault/.git/config'), 'secret\n')
  await write_file(join(root, 'work/named/a.md'), 'named\n')
  await write_file(join(root, 'work/unused/b.md'), 'unused\n')
  await write_file(
    join(root, 'vault/plan.md'),
    '# Plan\n\nSee [a](../../work/named/a.md).\n\n## Syncs\n\n- work/named\n'
  )
  const store = store_of(disk(join(root, 'store')))
  const out = output()
  assert.equal(
    await run_upload(['--json'], {
      stdout: out,
      root,
      state,
      phone: '+14155551234',
      store
    }),
    0
  )
  const report = JSON.parse(out.text())
  assert.ok(report.pushed.includes('work/named/a.md'))
  assert.ok(!report.pushed.includes('work/unused/b.md'))
  assert.ok(!report.pushed.includes('vault/.git/config'))
  assert.equal(await store.stat('people/+14155551234/work/unused/b.md'), null)
})

it('realness sync status reports pause and limit together', async t => {
  const { root, state, output, stdout, stderr } = await harness(t)
  const io = { root, state, stdout, stderr }
  await run(['sync', 'pause', '--json'], io)
  await run(['sync', 'bandwidth', '64', '--json'], io)
  assert.equal(await run(['sync', 'status', '--json'], io), 0)
  assert.deepEqual(json_last(output).result, {
    paused: true,
    kib: 64,
    local_only: false
  })
})
