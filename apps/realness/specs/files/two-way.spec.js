/**
 * z4: the Mac's `vault/` goes up only, its copy winning over the cloud's, and
 * no `.conflict` file is ever written. A file the Mac deleted goes from the
 * store when the record knew it; a file the record never saw stays. Every write
 * is guarded by the version it started from. `quarantine/` and org folders stay
 * both ways: others' changes come in through them.
 */
import { revision_written } from '#root/src/sync/plan-graph.js'
import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { members_html } from '#root/src/can/members.js'
import { store_of } from '#root/src/can/store.js'
import {
  gone_plan,
  trusted_sync,
  trusted_target,
  two_way
} from '#root/src/files/two-way.js'
import { zip } from '#root/src/files/zip.js'
import { PREVIEW_LINK } from '#root/src/files/preview-styles.js'
import { out_path } from '#root/lib/output.js'
import { read_items } from '#root/lib/items.js'

const PHONE = '+15555550100'
const base = `people/${PHONE}/`

/**
 * A Mac with a store beside it, and the record the next run reads.
 * @param {import('node:test').TestContext} t
 */
const mac = async t => {
  const dir = out_path(`two-way-test-${random_uuid()}`)
  const root = join(dir, 'harness')
  const store = store_of(disk(join(dir, 'store')))
  t.after(async () => {
    await revision_written(store)
    await rm(dir, { recursive: true, force: true })
  })
  await mkdir(join(root, 'vault'), { recursive: true })
  await mkdir(join(root, 'quarantine'), { recursive: true })
  const record = join(dir, 'state/sync-record.json')
  const sync = () => two_way({ root, store, phone: PHONE, record })
  const local = path => read_file(join(root, path), 'utf8')
  const put = async (path, text) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await write_file(join(root, path), text)
  }
  const remote = async path =>
    (await store.get(`${base}${path}`))?.body.toString()
  return { root, store, record, sync, local, put, remote }
}

it('a new file goes up, and a second pass is idle', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  const first = await run.sync()
  assert.deepEqual(first.pushed, ['vault/note.md'])
  assert.equal(await run.remote('vault/note.md'), 'a note\n')
  const again = await run.sync()
  assert.deepEqual(again.pushed, [])
  assert.deepEqual(again.unchanged, ['vault/note.md'])
})

it('the Mac top files go up, the Mac copy winning', async t => {
  const run = await mac(t)
  await run.put('AGENTS.md', 'rules\n')
  await run.put('rights.html', '<article></article>\n')
  await run.store.put(`${base}AGENTS.md`, Buffer.from('cloud\n'))
  const first = await run.sync()
  assert.deepEqual(first.pushed.sort(), ['AGENTS.md', 'rights.html'])
  assert.equal(await run.remote('AGENTS.md'), 'rules\n')
  assert.equal(await run.remote('rights.html'), '<article></article>\n')
  assert.equal(await run.remote('.ignore'), undefined)
  const again = await run.sync()
  assert.deepEqual(again.pushed, [])
})

it('the Mac copy wins when only the cloud moved', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await run.store.put(`${base}vault/note.md`, Buffer.from('from the cloud\n'))
  const report = await run.sync()
  assert.deepEqual(report.pushed, ['vault/note.md'])
  assert.deepEqual(report.pulled, [])
  assert.equal(await run.local('vault/note.md'), 'a note\n')
  assert.equal(await run.remote('vault/note.md'), 'a note\n')
})

it('a file only the cloud holds stays in the cloud', async t => {
  const run = await mac(t)
  await run.store.put(`${base}vault/theirs.md`, Buffer.from('theirs\n'))
  const report = await run.sync()
  assert.deepEqual(report.pulled, [])
  assert.equal(await run.remote('vault/theirs.md'), 'theirs\n')
  await assert.rejects(read_file(join(run.root, 'vault/theirs.md')))
})

it('trusted sync makes the cloud vault match the Mac', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.put('vault/A/a.md', 'a\n')
  await run.store.put(`${base}vault/theirs.md`, Buffer.from('theirs\n'))
  await run.store.put(`${base}vault/A/a.md`, Buffer.from('old\n'))
  await run.store.put(`${base}quarantine/x.md`, Buffer.from('waits\n'))
  for (const name of [
    '.memory/turns/m.html',
    'Sessions-public/s.html',
    'Refusals.html'
  ])
    await run.store.put(`${base}vault/${name}`, Buffer.from('cloud\n'))
  const report = await trusted_sync({ ...run, phone: PHONE })
  assert.deepEqual(report.deleted, ['vault/theirs.md'])
  assert.deepEqual(report.pushed.sort(), ['vault/A/a.md', 'vault/note.md'])
  assert.equal(await run.remote('vault/theirs.md'), undefined)
  assert.equal(await run.remote('vault/A/a.md'), 'a\n')
  assert.equal(await run.remote('quarantine/x.md'), 'waits\n')
  assert.equal(await run.remote('vault/Refusals.html'), 'cloud\n')
  assert.equal(await run.remote('vault/.memory/turns/m.html'), 'cloud\n')
  const again = await trusted_sync({ ...run, phone: PHONE })
  assert.deepEqual([...again.pushed, ...again.deleted], [])
})

it('f2: trusted sync sends an org plan the Mac changed', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.put('orgs/+family/Projects/plan.md', 'new plan\n')
  await run.put('orgs/+family/Archive/Projects/old.md', 'old plan\n')
  await run.put('orgs/+strangers/Projects/x.md', 'not mine\n')
  await run.store.put(
    'orgs/+strangers/Projects/x.md',
    Buffer.from('from them\n')
  )
  const report = await trusted_sync({ ...run, phone: PHONE })
  assert.equal(
    await run.store
      .get('orgs/+family/Projects/plan.md')
      .then(b => b.body.toString()),
    'new plan\n'
  )
  assert.equal(
    await run.store
      .get('orgs/+family/Archive/Projects/old.md')
      .then(b => b.body.toString()),
    'old plan\n'
  )
  assert.equal(
    await run.store
      .get('orgs/+strangers/Projects/x.md')
      .then(b => b.body.toString()),
    'from them\n'
  )
  assert.ok(report.pushed.includes('orgs/+family/Projects/plan.md'))
  assert.ok(report.pushed.includes('orgs/+family/Archive/Projects/old.md'))
})

it('f3: an archive move deletes the old cloud plan in the upload', async t => {
  const run = await mac(t)
  const plan = '---\nitemid: "/+15555550100/projects/11"\n---\n# Plan\n'
  const archived =
    '---\nitemid: "/+15555550100/projects/11"\narchived: 2026-12-18\n---\n# Plan\n'
  await run.put('vault/Projects/plan.md', plan)
  await run.put('vault/notes.md', 'note\n')
  await run.sync()
  await rm(join(run.root, 'vault/Projects/plan.md'))
  await run.put('vault/Archive/Projects/plan.md', archived)
  await rm(join(run.root, 'vault/notes.md'))
  const store = new Proxy(run.store, {
    get: (inner, name) =>
      name === 'delete'
        ? async (key, ...rest) => {
            if (await gone_plan(run.root, key))
              return inner.delete(key, ...rest)
          }
        : Reflect.get(inner, name)
  })
  await trusted_sync({
    root: run.root,
    store,
    phone: PHONE,
    record: run.record
  })
  await revision_written(store)
  assert.equal(await run.remote('vault/Projects/plan.md'), undefined)
  assert.equal(await run.remote('vault/Archive/Projects/plan.md'), archived)
  assert.equal(await run.remote('vault/notes.md'), 'note\n')
})

it('f6: edits, deletes, and moves outside chat reach the cloud', async t => {
  const run = await mac(t)
  await run.put('vault/edit.md', 'one\n')
  await run.put('vault/gone.md', 'gone\n')
  await run.put('vault/old/name.md', 'moved\n')
  await run.sync()
  await run.put('vault/edit.md', 'two\n')
  await rm(join(run.root, 'vault/gone.md'))
  await rm(join(run.root, 'vault/old/name.md'))
  await run.put('vault/new/name.md', 'moved\n')
  await run.store.put(`${base}vault/never.md`, Buffer.from('keep\n'))
  const store = await trusted_target({
    store: run.store,
    root: run.root,
    phone: PHONE,
    record: run.record,
    write: true,
    keep_deletes: true
  })
  await trusted_sync({
    root: run.root,
    store,
    phone: PHONE,
    record: run.record
  })
  assert.equal(await run.remote('vault/edit.md'), 'two\n')
  assert.equal(await run.remote('vault/gone.md'), undefined)
  assert.equal(await run.remote('vault/old/name.md'), undefined)
  assert.equal(await run.remote('vault/new/name.md'), 'moved\n')
  assert.equal(await run.remote('vault/never.md'), 'keep\n')
})

it('named folders move alone; vault alone is its top files', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'top\n')
  await run.put('vault/A/a.md', 'a\n')
  await run.put('vault/B/b.md', 'b\n')
  await run.sync()
  for (const path of ['vault/note.md', 'vault/A/a.md', 'vault/B/b.md'])
    await run.store.put(`${base}${path}`, Buffer.from('cloud\n'))
  const report = await two_way({
    root: run.root,
    store: run.store,
    phone: PHONE,
    record: run.record,
    folders: ['vault', 'vault/A']
  })
  assert.deepEqual(report.pushed.sort(), ['vault/A/a.md', 'vault/note.md'])
  assert.equal(await run.local('vault/B/b.md'), 'b\n')
  assert.equal(await run.remote('vault/B/b.md'), 'cloud\n')
  assert.equal(await run.remote('vault/note.md'), 'top\n')
})

it('a file the Mac moved goes up, guarded by the version it read', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await run.put('vault/note.md', 'edited here\n')
  const report = await run.sync()
  assert.deepEqual(report.pushed, ['vault/note.md'])
  assert.equal(await run.remote('vault/note.md'), 'edited here\n')
})

it('both moving keeps the Mac copy and the cloud copy as a conflict file', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await run.put('vault/note.md', 'edited here\n')
  await run.store.put(`${base}vault/note.md`, Buffer.from('edited there\n'))
  const report = await run.sync()
  assert.deepEqual(report.pushed, [])
  assert.deepEqual(report.kept_both, ['vault/note.md'])
  assert.equal(await run.local('vault/note.md'), 'edited here\n')
  assert.equal(await run.remote('vault/note.md'), 'edited here\n')
  assert.equal(await run.local('vault/note.conflict.md'), 'edited there\n')
  assert.equal(await run.remote('vault/note.conflict.md'), 'edited there\n')
  assert.deepEqual((await readdir(join(run.root, 'vault'))).sort(), [
    'note.conflict.md',
    'note.md'
  ])
})

it('a conflict copy both sides moved never gets a copy of its own', async t => {
  const run = await mac(t)
  await run.put('vault/note.conflict.md', 'a copy\n')
  await run.sync()
  await run.put('vault/note.conflict.md', 'edited here\n')
  await run.store.put(
    `${base}vault/note.conflict.md`,
    Buffer.from('edited there\n')
  )
  await run.sync()
  assert.equal(await run.local('vault/note.conflict.md'), 'edited here\n')
  assert.deepEqual(await readdir(join(run.root, 'vault')), ['note.conflict.md'])
})

it('a conflict copy is recorded with the three versions and the run', async t => {
  const run = await mac(t)
  await run.put('quarantine/x.md', 'first\n')
  await run.sync()
  await run.put('quarantine/x.md', 'mac\n')
  await run.store.put(`${base}quarantine/x.md`, Buffer.from('cloud\n'))
  const report = await run.sync()
  assert.deepEqual(report.kept_both, ['quarantine/x.md'])
  const page = await read_file(
    join(dirname(run.record), 'conflicts.html'),
    'utf8'
  )
  const [copy] = read_items(page, 'sync-conflict')
  assert.equal(copy.file, 'quarantine/x.md')
  assert.equal(copy.copy, 'quarantine/x.conflict.md')
  assert.ok(copy.was && copy.here && copy.there)
  assert.notEqual(copy.was, copy.here)
  assert.notEqual(copy.was, copy.there)
  assert.equal(copy.pid, String(process.pid))
  assert.ok(copy.record_read)
  const pushes = read_items(page, 'sync-push')
  assert.ok(
    pushes.some(
      push => push.file === 'quarantine/x.md' && push.version === copy.was
    )
  )
})

it('r1: two syncs at once make no echo copy of the Mac own edit', async t => {
  const run = await mac(t)
  await run.put('quarantine/x.md', 'first\n')
  await Promise.all([run.sync(), run.sync()])
  await run.put('quarantine/x.md', 'second\n')
  const report = await run.sync()
  assert.deepEqual(report.kept_both, [])
  await assert.rejects(run.local('quarantine/x.conflict.md'))
  assert.equal(await run.remote('quarantine/x.md'), 'second\n')
})

it('quarantine travels both ways, at the same path', async t => {
  const run = await mac(t)
  await run.put('quarantine/actor-1/vault/Projects/plan.md', 'a change\n')
  const up = await run.sync()
  assert.deepEqual(up.pushed, ['quarantine/actor-1/vault/Projects/plan.md'])
  assert.equal(
    await run.remote('quarantine/actor-1/vault/Projects/plan.md'),
    'a change\n'
  )
  await run.store.put(
    `${base}quarantine/actor-2/vault/Waiting.md`,
    Buffer.from('held\n')
  )
  const down = await run.sync()
  assert.deepEqual(down.pulled, ['quarantine/actor-2/vault/Waiting.md'])
  assert.equal(await run.local('quarantine/actor-2/vault/Waiting.md'), 'held\n')
})

it('a file the store lost goes back up', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await run.store.delete(`${base}vault/note.md`)
  const report = await run.sync()
  assert.deepEqual(report.pushed, ['vault/note.md'])
  assert.deepEqual(report.deleted, [])
  assert.equal(await run.remote('vault/note.md'), 'a note\n')
})

it('w3: a file the Mac deleted stays deleted, and goes from the store', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await rm(join(run.root, 'vault/note.md'))
  const report = await run.sync()
  assert.deepEqual(report.deleted, ['vault/note.md'])
  assert.deepEqual(report.pulled, [])
  assert.equal(await run.remote('vault/note.md'), undefined)
  const again = await run.sync()
  assert.deepEqual(again.pulled, [])
  await assert.rejects(read_file(join(run.root, 'vault/note.md')))
})

it('a vault page goes up linking the Realness stylesheets', async t => {
  const run = await mac(t)
  await run.put(
    'vault/page.html',
    '<!doctype html>\n<title>Page</title>\n<p>hi</p>\n'
  )
  await run.sync()
  const up = await run.remote('vault/page.html')
  assert.match(up, /href="https:\/\/realness\.online\/style\.css"/)
  assert.equal(await run.local('vault/page.html'), up)
  const again = await run.sync()
  assert.deepEqual(again.pushed, [])
})

it('w3: a file sync skips is never pulled and never deleted', async t => {
  const run = await mac(t)
  await run.store.put(`${base}vault/.obsidian/app.json`, '{}')
  await run.put('vault/.obsidian/app.json', '{}')
  await run.sync()
  const again = await run.sync()
  assert.deepEqual(again.deleted, [])
  assert.deepEqual(again.pulled, [])
  assert.equal(await run.remote('vault/.obsidian/app.json'), '{}')
})

it('a file the Mac deleted goes, even when the cloud edited it since', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await rm(join(run.root, 'vault/note.md'))
  await run.store.put(`${base}vault/note.md`, 'edited there\n')
  const report = await run.sync()
  assert.deepEqual(report.deleted, ['vault/note.md'])
  assert.deepEqual(report.pulled, [])
  assert.equal(await run.remote('vault/note.md'), undefined)
  await assert.rejects(read_file(join(run.root, 'vault/note.md')))
})

it('a file edited after the store lost it goes back up', async t => {
  const run = await mac(t)
  await run.put('vault/note.md', 'a note\n')
  await run.sync()
  await run.put('vault/note.md', 'edited here\n')
  await run.store.delete(`${base}vault/note.md`)
  const report = await run.sync()
  assert.deepEqual(report.deleted, [])
  assert.deepEqual(report.pushed, ['vault/note.md'])
  assert.equal(await run.local('vault/note.md'), 'edited here\n')
  assert.equal(await run.remote('vault/note.md'), 'edited here\n')
})

it('x3: an org folder on the Mac moves both ways, and no members page', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.store.put(
    'orgs/+family/Projects/plan.md',
    Buffer.from('from the cloud\n')
  )
  const down = await run.sync()
  assert.deepEqual(down.pulled, ['orgs/+family/Projects/plan.md'])
  assert.equal(
    await run.local('orgs/+family/Projects/plan.md'),
    'from the cloud\n'
  )
  assert.deepEqual((await run.sync()).pushed, [])
  await run.put('orgs/+family/Projects/plan.md', 'edited here\n')
  const up = await run.sync()
  assert.deepEqual(up.pushed, ['orgs/+family/Projects/plan.md'])
  assert.equal(
    (await run.store.get('orgs/+family/Projects/plan.md'))?.body.toString(),
    'edited here\n'
  )
  await assert.rejects(read_file(join(run.root, 'orgs/+family/members.html')))
})

it('x2: an org data folder belongs to its export, never the Mac', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.store.put(
    'orgs/+family/data/stories/a.html',
    Buffer.from('exported\n')
  )
  await run.put('orgs/+family/data/stories/b.html', 'old copy\n')
  const report = await run.sync()
  assert.deepEqual([...report.pulled, ...report.pushed], [])
  await assert.rejects(
    read_file(join(run.root, 'orgs/+family/data/stories/a.html'))
  )
  assert.equal(await run.store.get('orgs/+family/data/stories/b.html'), null)
})

it('x3: an org the Mac is not in never comes down', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+other/members.html',
    Buffer.from(
      members_html({ name: '+other', founder: { phone: '+15555550199' } })
    )
  )
  await run.store.put('orgs/+other/note.md', Buffer.from('not mine\n'))
  const report = await run.sync()
  assert.deepEqual(report.pulled, [])
})

it('named org folders move alone, and an org left unnamed stays', async t => {
  const run = await mac(t)
  await run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )
  await run.store.put('orgs/+family/data/a/one.html', Buffer.from('a\n'))
  await run.store.put('orgs/+family/data/b/two.html', Buffer.from('b\n'))
  const named = await two_way({
    root: run.root,
    store: run.store,
    phone: PHONE,
    record: run.record,
    folders: ['orgs/+family/data/a']
  })
  assert.deepEqual(named.pulled, ['orgs/+family/data/a/one.html'])
  await assert.rejects(
    read_file(join(run.root, 'orgs/+family/data/b/two.html'))
  )
  const none = await two_way({
    root: run.root,
    store: run.store,
    phone: PHONE,
    record: run.record,
    folders: ['vault']
  })
  assert.deepEqual(none.pulled, [])
})

const ENTRY =
  '<article itemscope itemtype="/sessions/message" itemid="/sessions/x/1"></article>\n'
const LINK = `${PREVIEW_LINK}\n`

it('w5: a packed session goes up as plain x.html, styled, and never as x.html.gz', async t => {
  const run = await mac(t)
  await mkdir(join(run.root, 'vault/Sessions'), { recursive: true })
  await write_file(
    join(run.root, 'vault/Sessions/s.html.gz'),
    zip(Buffer.from(ENTRY))
  )
  const report = await run.sync()
  assert.deepEqual(report.pushed, ['vault/Sessions/s.html'])
  assert.equal(await run.remote('vault/Sessions/s.html'), LINK + ENTRY)
  assert.equal(await run.remote('vault/Sessions/s.html.gz'), undefined)
  const again = await run.sync()
  assert.deepEqual(again.pushed, [])
  assert.deepEqual(again.unchanged, ['vault/Sessions/s.html'])
})

it('s1: a session chat wrote in the cloud comes down packed, and stays', async t => {
  const run = await mac(t)
  await run.store.put(`${base}vault/Sessions/chat.html`, Buffer.from(ENTRY))
  const report = await run.sync()
  assert.deepEqual(report.pulled, ['vault/Sessions/chat.html'])
  assert.deepEqual(await readdir(join(run.root, 'vault/Sessions')), [
    'chat.html.gz'
  ])
  const styled = await run.sync()
  assert.deepEqual(styled.pushed, ['vault/Sessions/chat.html'])
  assert.equal(await run.remote('vault/Sessions/chat.html'), LINK + ENTRY)
  const again = await run.sync()
  assert.deepEqual([...again.pulled, ...again.pushed, ...again.deleted], [])
  await run.store.put(
    `${base}vault/Sessions/chat.html`,
    Buffer.from(`${ENTRY}${ENTRY}`)
  )
  const newer = await run.sync()
  assert.deepEqual(newer.pulled, ['vault/Sessions/chat.html'])
  assert.deepEqual(newer.pushed, [])
})

it('b4: a plan the cloud changed while the Mac did not comes down', async t => {
  const run = await mac(t)
  const plan = 'vault/Projects/poster/index.md'
  await run.put(plan, 'old plan\n')
  await run.sync()
  await run.store.put(`${base}${plan}`, Buffer.from('actor edit\n'))
  const report = await run.sync()
  assert.deepEqual(report.pulled, [plan])
  assert.equal(await run.local(plan), 'actor edit\n')
  const again = await run.sync()
  assert.deepEqual([...again.pulled, ...again.pushed], [])
})

it('b10: a plan the Mac moved leaves no old cloud copy when the record never saw it', async t => {
  const run = await mac(t)
  const plan = '---\nitemid: "/+15555550100/projects/7"\n---\n# Plan\n'
  await run.put('vault/Archive/Projects/moved/index.md', plan)
  await run.store.put(`${base}vault/Projects/moved/index.md`, Buffer.from(plan))
  await run.store.put(
    `${base}vault/Projects/orphan/index.md`,
    Buffer.from('---\nitemid: "/+15555550100/projects/8"\n---\n# Orphan\n')
  )
  const report = await run.sync()
  assert.deepEqual(report.deleted, ['vault/Projects/moved/index.md'])
  assert.equal(await run.remote('vault/Projects/moved/index.md'), undefined)
  assert.equal(await run.local('vault/Archive/Projects/moved/index.md'), plan)
  assert.ok(await run.remote('vault/Projects/orphan/index.md'))
  await assert.rejects(
    read_file(join(run.root, 'vault/Projects/orphan/index.md'))
  )
})

it('b14: an archived plan from chat moves the Mac plan and leaves no old copy', async t => {
  const run = await mac(t)
  const old = '---\nitemid: "/+15555550100/projects/9"\n---\n# Plan\n'
  const archived =
    '---\nitemid: "/+15555550100/projects/9"\narchived: 2026-12-16\n---\n# Plan\n'
  await run.put('vault/Projects/bug.md', old)
  await run.sync()
  await run.store.put(
    `${base}vault/Archive/Projects/bug.md`,
    Buffer.from(archived)
  )
  const report = await run.sync()
  assert.equal(await run.local('vault/Archive/Projects/bug.md'), archived)
  assert.equal(await run.remote('vault/Archive/Projects/bug.md'), archived)
  assert.equal(await run.remote('vault/Projects/bug.md'), undefined)
  await assert.rejects(read_file(join(run.root, 'vault/Projects/bug.md')))
  assert.ok(report.pulled.includes('vault/Archive/Projects/bug.md'))
})

it('f5: the archive step reads no page it cannot use', async t => {
  const run = await mac(t)
  const gone = 'vault/Archive/Projects/gone/index.md'
  await run.put(gone, '---\nitemid: "/+15555550100/projects/10"\n---\n# Gone\n')
  await run.sync()
  await rm(join(run.root, gone))
  await run.sync()
  for (const path of [
    'vault/Archive/Projects/gone/Runs/r.html',
    'vault/Archive/Projects/gone/Leads/l.md'
  ])
    await run.store.put(`${base}${path}`, Buffer.from('run\n'))
  const read = []
  const store = new Proxy(run.store, {
    get: (inner, name) =>
      name === 'get'
        ? key => {
            read.push(key)
            return inner.get(key)
          }
        : Reflect.get(inner, name)
  })
  await two_way({ root: run.root, store, phone: PHONE, record: run.record })
  await revision_written(store)
  assert.deepEqual(
    read.filter(key => key.includes('Archive/Projects/gone/')),
    []
  )
})

it('f4: a sync stopped partway keeps the folders it finished', async t => {
  const run = await mac(t)
  await run.put('vault/A/a.md', 'a\n')
  await run.put('vault/B/b.md', 'b\n')
  const store = new Proxy(run.store, {
    get: (inner, name) =>
      name === 'put'
        ? (key, ...rest) => {
            if (key.endsWith('vault/B/b.md'))
              return Promise.reject(new Error('stopped'))
            return inner.put(key, ...rest)
          }
        : Reflect.get(inner, name)
  })
  await assert.rejects(
    two_way({
      root: run.root,
      store,
      phone: PHONE,
      record: run.record,
      folders: ['vault', 'vault/A', 'vault/B']
    })
  )
  await revision_written(store)
  const saved = JSON.parse(await read_file(run.record, 'utf8'))
  assert.ok(saved['vault/A/a.md'])
  assert.equal(saved['vault/B/b.md'], undefined)
})

it('b12: a file renamed on the Mac does not come back under its old name', async t => {
  const run = await mac(t)
  await run.put('vault/Projects/x/a.js', 'new\n')
  await run.store.put(`${base}vault/Projects/x/a.mjs`, Buffer.from('old\n'))
  const first = await run.sync()
  assert.deepEqual(first.deleted, ['vault/Projects/x/a.mjs'])
  assert.equal(await run.remote('vault/Projects/x/a.mjs'), undefined)
  await run.sync()
  const again = await run.sync()
  assert.deepEqual(again.pulled, [])
  assert.deepEqual(again.pushed, [])
  assert.equal(await run.local('vault/Projects/x/a.js'), 'new\n')
  await assert.rejects(read_file(join(run.root, 'vault/Projects/x/a.mjs')))
})

/** An org the phone founded, so its folder moves both ways. */
const family = run =>
  run.store.put(
    'orgs/+family/members.html',
    Buffer.from(
      members_html({
        name: '+family',
        founder: { phone: PHONE },
        members: [{ phone: PHONE }]
      })
    )
  )

it('i1: a vault file renamed, moved, and edited leaves no old cloud copy', async t => {
  const run = await mac(t)
  await run.put('vault/Resources/data.csv', 'a,b\n')
  await run.sync()
  await mkdir(join(run.root, 'vault/Areas'), { recursive: true })
  await rm(join(run.root, 'vault/Resources/data.csv'))
  await run.put('vault/Areas/table.csv', 'a,b\n1,2\n')
  const report = await run.sync()
  assert.deepEqual(report.deleted, ['vault/Resources/data.csv'])
  assert.equal(await run.remote('vault/Resources/data.csv'), undefined)
  assert.equal(await run.remote('vault/Areas/table.csv'), 'a,b\n1,2\n')
  const again = await run.sync()
  assert.deepEqual([...again.pulled, ...again.pushed, ...again.deleted], [])
})

it('i1: an org file the Mac renamed leaves no old copy on either side', async t => {
  const run = await mac(t)
  await family(run)
  await run.put('orgs/+family/Resources/data.csv', 'a,b\n')
  await run.sync()
  await rm(join(run.root, 'orgs/+family/Resources/data.csv'))
  await run.put('orgs/+family/Areas/table.csv', 'a,b\n1,2\n')
  await run.sync()
  const again = await run.sync()
  assert.deepEqual([...again.pulled, ...again.pushed, ...again.deleted], [])
  assert.equal(await run.store.get('orgs/+family/Resources/data.csv'), null)
  await assert.rejects(
    read_file(join(run.root, 'orgs/+family/Resources/data.csv'))
  )
})

it('i1: an org file the cloud renamed leaves no old copy on the Mac', async t => {
  const run = await mac(t)
  await family(run)
  await run.put('orgs/+family/Resources/data.csv', 'a,b\n')
  await run.sync()
  await run.store.delete('orgs/+family/Resources/data.csv')
  await run.store.put('orgs/+family/Areas/table.csv', Buffer.from('a,b\n1,2\n'))
  await run.sync()
  const again = await run.sync()
  assert.deepEqual([...again.pulled, ...again.pushed, ...again.deleted], [])
  assert.equal(await run.local('orgs/+family/Areas/table.csv'), 'a,b\n1,2\n')
  await assert.rejects(
    read_file(join(run.root, 'orgs/+family/Resources/data.csv'))
  )
  assert.equal(await run.store.get('orgs/+family/Resources/data.csv'), null)
})

it('w5: a session under its old cloud name moves to x.html once', async t => {
  const run = await mac(t)
  await mkdir(join(run.root, 'vault/Sessions'), { recursive: true })
  await mkdir(dirname(run.record), { recursive: true })
  const packed = zip(Buffer.from(ENTRY))
  await write_file(join(run.root, 'vault/Sessions/s.html.gz'), packed)
  await run.store.put(`${base}vault/Sessions/s.html.gz`, packed)
  const listed = await run.store.walk_meta(`${base}vault/Sessions/`)
  await write_file(
    run.record,
    JSON.stringify({ 'vault/Sessions/s.html.gz': listed['s.html.gz'].version })
  )
  const report = await run.sync()
  assert.deepEqual(report.pushed, ['vault/Sessions/s.html'])
  assert.deepEqual(report.deleted, ['vault/Sessions/s.html.gz'])
  assert.equal(await run.remote('vault/Sessions/s.html.gz'), undefined)
  assert.equal(await run.remote('vault/Sessions/s.html'), LINK + ENTRY)
})
