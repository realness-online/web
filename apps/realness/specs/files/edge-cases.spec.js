/**
 * m1: filesystem and clock edge cases keep data whole through sync.
 */
import assert from 'node:assert/strict'
import { execFile as exec_file } from 'node:child_process'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  chmod,
  lstat,
  mkdir,
  readFile as read_file,
  readlink,
  rm,
  stat,
  symlink,
  utimes,
  writeFile as write_file
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { promisify } from 'node:util'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { version_sync } from '#root/src/files/version-node.js'
import { edited_folders } from '#root/src/files/sync-check.js'
import { two_way } from '#root/src/files/two-way.js'
import { upload } from '#root/src/files/upload.js'
import { write_whole } from '#root/src/files/whole.js'
import { out_path } from '#root/lib/output.js'

const PHONE = '+15555550100'
const base = `people/${PHONE}/`
const run = promisify(exec_file)

const mac = async t => {
  const dir = out_path(`edge-cases-${random_uuid()}`)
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
  return { dir, root, store, record, sync, put, remote }
}

const memory_store = () => {
  const files = new Map()
  const entry = key => {
    const body = files.get(key)
    return body ? { body, version: version_sync(body) } : null
  }
  return {
    walk_meta: async prefix =>
      Object.fromEntries(
        [...files]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, body]) => [
            key.slice(prefix.length),
            { version: version_sync(body) }
          ])
      ),
    get: async key => entry(key),
    stat: async key => {
      const found = entry(key)
      return found ? { version: found.version } : null
    },
    put: async (key, body) => {
      const bytes = Buffer.from(body)
      files.set(key, bytes)
      return version_sync(bytes)
    },
    delete: async key => {
      files.delete(key)
    },
    list: async () => ({ files: [], folders: [] })
  }
}

it('m1: a case collision holds the extra cloud copy and keeps every byte', async t => {
  const dir = out_path(`edge-case-${random_uuid()}`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'harness')
  await mkdir(join(root, 'quarantine'), { recursive: true })
  const store = memory_store()
  const record = join(dir, 'state/sync-record.json')
  await store.put(`${base}quarantine/Note.md`, Buffer.from('upper\n'))
  await store.put(`${base}quarantine/note.md`, Buffer.from('lower\n'))
  const report = await two_way({ root, store, phone: PHONE, record })
  const upper = await store.get(`${base}quarantine/Note.md`)
  const lower = await store.get(`${base}quarantine/note.md`)
  assert.equal(upper.body.toString(), 'upper\n')
  assert.equal(lower.body.toString(), 'lower\n')
  assert.equal(report.postponed.length, 1)
  const local = await read_file(join(root, 'quarantine', 'Note.md'), 'utf8')
  assert.ok(['upper\n', 'lower\n'].includes(local))
})

it('m1: a symlink stays a link and a sync never writes through it', async t => {
  const run = await mac(t)
  const outside = join(run.dir, 'outside')
  await mkdir(outside, { recursive: true })
  await write_file(join(outside, 'note.md'), 'keep\n')
  await mkdir(join(run.root, 'quarantine'), { recursive: true })
  await symlink(
    join(outside, 'note.md'),
    join(run.root, 'quarantine/linked.md')
  )
  await symlink(outside, join(run.root, 'quarantine/linked-dir'))
  await run.store.put(`${base}quarantine/linked.md`, Buffer.from('cloud\n'))
  await run.store.put(
    `${base}quarantine/linked-dir/escaped.md`,
    Buffer.from('cloud\n')
  )
  await assert.rejects(run.sync(), /target is a link/)
  assert.equal(
    await readlink(join(run.root, 'quarantine/linked.md')),
    join(outside, 'note.md')
  )
  assert.equal(await read_file(join(outside, 'note.md'), 'utf8'), 'keep\n')
  assert.equal(
    (await lstat(join(run.root, 'quarantine/linked-dir'))).isSymbolicLink(),
    true
  )
  await assert.rejects(read_file(join(outside, 'escaped.md')), {
    code: 'ENOENT'
  })
  const uploaded = await upload({
    root: run.root,
    store: run.store,
    phone: PHONE
  })
  assert.ok(!uploaded.pushed.includes('quarantine/linked.md'))
  assert.ok(!uploaded.pushed.some(path => path.includes('escaped.md')))
})

it('m1: a file rewrite keeps its executable mode and extended attributes', async t => {
  const run = await mac(t)
  const path = join(run.root, 'quarantine/tool.sh')
  await write_file(join(run.root, 'vault/tool.sh'), 'old\n')
  await run.sync()
  await mkdir(dirname(path), { recursive: true })
  await write_file(path, 'old\n')
  await chmod(path, 0o751)
  let xattr_ok = true
  try {
    await run('xattr', ['-w', 'com.realness.m1', 'keep', path])
  } catch {
    xattr_ok = false
  }
  await run.sync()
  await run.store.put(`${base}quarantine/tool.sh`, Buffer.from('new\n'))
  await run.sync()
  assert.equal(await read_file(path, 'utf8'), 'new\n')
  assert.equal((await stat(path)).mode & 0o777, 0o751)
  if (xattr_ok) {
    const { stdout } = await run('xattr', ['-px', 'com.realness.m1', path])
    assert.equal(stdout.trim(), '6b 65 65 70')
  }
  await write_whole(path, 'again\n')
  assert.equal((await stat(path)).mode & 0o777, 0o751)
})

it('m1: a future seen time or rounded file date still opens the edited folder', async t => {
  const dir = out_path(`edge-clock-${random_uuid()}`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'harness')
  await mkdir(join(root, 'vault/Projects'), { recursive: true })
  const path = join(root, 'vault/Projects/a.md')
  await write_file(path, 'x\n')
  const at = new Date('2026-12-16T12:00:00.000Z')
  await utimes(path, at, at)
  await utimes(join(root, 'vault/Projects'), at, at)
  await utimes(join(root, 'vault'), at, at)
  const ahead = await edited_folders(
    root,
    '2026-12-16T13:00:00.000Z',
    Date.parse('2026-12-16T12:30:00.000Z')
  )
  assert.ok(ahead.includes('vault/Projects'))
  const rounded = await edited_folders(
    root,
    '2026-12-16T12:00:00.500Z',
    Date.parse('2026-12-16T12:00:01.000Z')
  )
  assert.ok(rounded.includes('vault/Projects'))
})
