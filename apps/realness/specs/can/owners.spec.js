import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync as gzip_sync } from 'node:zlib'
import { disk } from '../../src/can/disk.js'
import { mac_owned } from '../../src/can/owners.js'
import { store_of } from '../../src/can/store.js'

const A = '+14155550001'
const dirs = []
after(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })))

const folder = name => {
  const dir = mkdtempSync(join(tmpdir(), `owners-${name}-`))
  dirs.push(dir)
  return dir
}
const write = (dir, path, body) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), body)
}

/** A production copy that holds an old version of every file. */
const setup = async () => {
  const copy = store_of(disk(folder('copy')))
  const vault = folder('vault')
  const quarantine = folder('quarantine')
  const orgs = folder('orgs')
  for (const key of [
    `people/${A}/vault/Projects/plan.md`,
    `people/${A}/quarantine/halo/note.md`,
    'orgs/+sms/Projects/plan.md',
    'orgs/+sms/members.html',
    'orgs/+sms/Projects/members.html',
    'orgs/+realness/members.html'
  ])
    await copy.put(key, Buffer.from('copy'))
  write(vault, 'Projects/plan.md', 'mac')
  write(vault, 'Sessions/one.html.gz', gzip_sync('session'))
  write(quarantine, 'halo/note.md', 'mac')
  write(orgs, '+sms/Projects/plan.md', 'mac')
  const storage = mac_owned({
    storage: copy,
    owner: A,
    vault,
    quarantine,
    orgs
  })
  return { storage, copy }
}

const text = async (storage, key) => (await storage.get(key))?.body.toString()

it('your vault, quarantine, and org files read from the Mac', async () => {
  const { storage } = await setup()
  assert.equal(await text(storage, `people/${A}/vault/Projects/plan.md`), 'mac')
  assert.equal(
    await text(storage, `people/${A}/quarantine/halo/note.md`),
    'mac'
  )
  assert.equal(await text(storage, 'orgs/+sms/Projects/plan.md'), 'mac')
})

it('a session kept zipped on the Mac reads under its plain name', async () => {
  const { storage } = await setup()
  assert.equal(
    await text(storage, `people/${A}/vault/Sessions/one.html`),
    'session'
  )
  const { files } = await storage.list(`people/${A}/vault/Sessions/`)
  assert.deepEqual(files, ['one.html'])
})

it('everything else still reads from the copy', async () => {
  const { storage, copy } = await setup()
  await copy.put('people/+14155550002/vault/x.md', Buffer.from('copy'))
  assert.equal(await text(storage, 'people/+14155550002/vault/x.md'), 'copy')
})

it('member lists and orgs the Mac lacks read from the copy', async () => {
  const { storage } = await setup()
  assert.equal(await text(storage, 'orgs/+sms/members.html'), 'copy')
  assert.equal(await text(storage, 'orgs/+sms/Projects/members.html'), 'copy')
  assert.equal(await text(storage, 'orgs/+realness/members.html'), 'copy')
  const { folders } = await storage.list('orgs/')
  assert.deepEqual(folders.sort(), ['+realness', '+sms'])
  const listed = await storage.list('orgs/+sms/')
  assert.ok(listed.files.includes('members.html'))
  const walked = Object.keys(await storage.walk('orgs/+sms/')).sort()
  assert.deepEqual(walked, [
    'Projects/members.html',
    'Projects/plan.md',
    'members.html'
  ])
})

it('a write the Mac does not own is refused with a warning', async () => {
  const { storage } = await setup()
  for (const key of [
    'people/+14155550002/vault/x.md',
    `people/${A}/posters/p.svg`,
    'orgs/+sms/members.html',
    'orgs/+sms/Projects/members.html'
  ])
    await assert.rejects(storage.put(key, Buffer.from('x')), {
      status: 403,
      message: /realness\.online/
    })
  await assert.rejects(storage.delete('orgs/+realness/members.html'), {
    status: 403
  })
})

it('your files and the server records stay writable', async () => {
  const { storage } = await setup()
  await storage.put(`people/${A}/vault/new.md`, Buffer.from('a'))
  await storage.put('orgs/+sms/Projects/new.md', Buffer.from('b'))
  await storage.put('halos/h1', Buffer.from('c'))
  assert.equal(await text(storage, 'orgs/+sms/Projects/new.md'), 'b')
})

it('your vault graph and its change log stay writable on the Mac', async () => {
  const { storage } = await setup()
  await storage.put(`people/${A}/graph-log.html`, Buffer.from('log'))
  await storage.put(`people/${A}/graph.rl`, Buffer.from('graph'))
  assert.equal(await text(storage, `people/${A}/graph-log.html`), 'log')
  await assert.rejects(
    storage.put('people/+14155550002/graph-log.html', Buffer.from('x')),
    { status: 403 }
  )
})
