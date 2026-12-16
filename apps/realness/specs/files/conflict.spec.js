/**
 * c1: a vault file edited on the Mac and in the cloud keeps both contents.
 * The Mac copy stays at the name; the cloud copy lands beside it as a
 * `.conflict` file on the Mac and in the store.
 */
import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { two_way } from '#root/src/files/two-way.js'
import { out_path } from '#root/lib/output.js'

const PHONE = '+15555550100'
const base = `people/${PHONE}/`

const mac = async t => {
  const dir = out_path(`conflict-${random_uuid()}`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'harness')
  const store = store_of(disk(join(dir, 'store')))
  await mkdir(join(root, 'vault'), { recursive: true })
  const record = join(dir, 'state/sync-record.json')
  const sync = () => two_way({ root, store, phone: PHONE, record })
  const put = async (path, text) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await write_file(join(root, path), text)
  }
  const remote = async path =>
    (await store.get(`${base}${path}`))?.body.toString()
  return { root, store, record, sync, put, remote }
}

it('c1: a vault file edited on Mac and cloud keeps both contents as conflict copies', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'base\n')
  await run.sync()
  await run.put('vault/note.md', 'mine\n')
  await run.store.put(`${base}vault/note.md`, Buffer.from('theirs\n'))
  const report = await run.sync()
  assert.deepEqual(report.kept_both, ['vault/note.md'])
  assert.equal(await run.remote('vault/note.md'), 'mine\n')
  assert.equal(await run.remote('vault/note.conflict.md'), 'theirs\n')
  assert.equal(
    await read_file(join(run.root, 'vault/note.md'), 'utf8'),
    'mine\n'
  )
  assert.equal(
    await read_file(join(run.root, 'vault/note.conflict.md'), 'utf8'),
    'theirs\n'
  )
  const again = await run.sync()
  assert.deepEqual(again.kept_both, [])
  assert.deepEqual(again.conflicts ?? [], [])
  assert.deepEqual(
    again.pushed.filter(name => name.includes('.conflict.')),
    []
  )
})
