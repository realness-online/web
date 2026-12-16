import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readFile as read_file,
  readdir,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { upload } from '#root/src/files/upload.js'
import { write_whole } from '#root/src/files/whole.js'

const PHONE = '+15555550100'

const setup = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'whole-'))
  const root = join(dir, 'harness')
  await mkdir(join(root, 'vault'), { recursive: true })
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { root, store: store_of(disk(join(dir, 'store'))) }
}

it('a1: a write replaces the file whole and leaves no temp behind', async t => {
  const { root } = await setup(t)
  const path = join(root, 'vault', 'note.md')
  await write_file(path, 'old\n')
  const before = await stat(path)
  await write_whole(path, 'new\n')
  const after = await stat(path)
  assert.notEqual(after.ino, before.ino, 'the new bytes land at a new inode')
  assert.equal(await read_file(path, 'utf8'), 'new\n')
  assert.deepEqual(await readdir(dirname(path)), ['note.md'])
})

it('a1: an interrupted write leaves the old file whole and nothing partial uploads', async t => {
  const { root, store } = await setup(t)
  const path = join(root, 'vault', 'note.md')
  await write_file(path, 'old\n')
  await write_file(join(root, 'vault', 'half-written.tmp'), 'part')
  assert.equal(await read_file(path, 'utf8'), 'old\n')
  const report = await upload({ phone: PHONE, root, store })
  assert.deepEqual(report.pushed, ['vault/note.md'])
  assert.equal(
    (await store.get(`people/${PHONE}/vault/note.md`)).body.toString(),
    'old\n'
  )
  assert.equal(await store.get(`people/${PHONE}/vault/half-written.tmp`), null)
})
