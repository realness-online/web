import { store_of } from '#root/src/can/store.js'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  mkdir,
  readFile,
  rename,
  rm,
  utimes,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { rights } from '#root/src/sync/rights.js'
import {
  issue_harness_pass,
  issue_recovery_pass
} from '#root/src/sign-on/node/recovery-pass.js'
import { actor_client } from '#root/src/harness/actor.js'
import { return_files } from '#root/src/harness/return.js'
import {
  fetch_skipped,
  folder_name,
  light_policy,
  light_skips,
  load_folder,
  read_loaded,
  read_skipped
} from '#root/src/harness/light.js'
import { read_start_copy } from '#root/src/harness/start-copy.js'
import { sync_service } from '#root/src/sync/server.js'
import { recover } from '#root/src/harness/recover.js'
import { members_html } from '#root/src/can/members.js'

const secret = 'light-test-secret-at-least-thirty-two-bytes!'
const phone = '+14155550125'
const id = 'a-11a700000001'
const dir = new URL(
  `../../../../artifacts/realness/light-${randomUUID()}/`,
  import.meta.url
).pathname
const DAY = 24 * 60 * 60 * 1000
const OLD = '.pi/agent/sessions/--realness--/old.jsonl'
const NEW = '.pi/agent/sessions/--realness--/new.jsonl'
const BIG = 'work/big.bin'
let storage, server, url

before(async () => {
  storage = store_of(disk(join(dir, 'bucket')))
  const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
  await put('.ignore', '')
  await put(
    'package.json',
    JSON.stringify({ realness: { light: { days: 14, bytes: 1000 } } })
  )
  await put('vault/plans/p.md', '# Plan\n')
  await put(NEW, '{"type":"session"}\n')
  await put(OLD, '{"type":"session","old":true}\n')
  await put(BIG, randomBytes(2000))
  const month_ago = new Date(Date.now() - 30 * DAY)
  await utimes(
    join(dir, 'bucket', `people/${phone}/${OLD}.gz`),
    month_ago,
    month_ago
  )
  server = sync_service({
    storage,
    rights: rights(storage),
    project: 'none',
    certs: async () => ({}),
    halo_pass_secret: secret,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  server.closeAllConnections()
  await new Promise(done => server.close(done))
  await rm(dir, { recursive: true, force: true })
})

it('vault history stays remote on a light VM until fetched', async () => {
  const owner = '+14155550140'
  const prefix = `people/${owner}/`
  const old = 'vault/Sessions/old.jsonl'
  const recent = 'vault/Sessions/recent.jsonl'
  await storage.put(`${prefix}.ignore`, '')
  await storage.put(
    `${prefix}package.json`,
    JSON.stringify({
      realness: { sessions: 'vault/Sessions', light: { days: 14, bytes: 1000 } }
    })
  )
  await storage.put(`${prefix}${old}`, '{"type":"session","id":"old"}\n')
  await storage.put(`${prefix}${recent}`, '{"type":"session","id":"recent"}\n')
  const month_ago = new Date(Date.now() - 30 * DAY)
  await utimes(join(dir, 'bucket', `${prefix}${old}.gz`), month_ago, month_ago)
  const root = join(dir, 'vault-vm')
  const state = join(root, '.pi/agent/state')
  await mkdir(root, { recursive: true })
  const recovered = await recover(
    url,
    () => issue_recovery_pass({ phone: owner, id }, secret),
    root,
    { state, starter: null }
  )
  assert.deepEqual(recovered.light, { skipped: 1 })
  await assert.rejects(readFile(join(root, old)), { code: 'ENOENT' })
  assert.equal(
    await readFile(join(root, recent), 'utf8'),
    '{"type":"session","id":"recent"}\n'
  )
  const issue = async () => issue_harness_pass({ phone: owner, id }, secret)
  const { store } = await actor_client({ url, issue, state })
  const nothing = { written: [], deleted: [], refused: [] }
  assert.deepEqual(await return_files({ root, state, store }), nothing)
  await assert.rejects(readFile(join(root, old)), { code: 'ENOENT' })
  assert.ok(await storage.get(`${prefix}${old}`))
  assert.deepEqual(await fetch_skipped({ root, state, store, path: old }), {
    path: old,
    fetched: true
  })
  assert.equal(
    await readFile(join(root, old), 'utf8'),
    '{"type":"session","id":"old"}\n'
  )
  assert.deepEqual([...read_skipped(state)], [])
  assert.deepEqual(await return_files({ root, state, store }), nothing)
})

it('light policy: unset is full; true takes defaults; bad numbers refuse', () => {
  assert.equal(light_policy(JSON.stringify({ realness: {} })), null)
  assert.equal(light_policy(null), null)
  assert.deepEqual(
    light_policy(JSON.stringify({ realness: { light: true } })),
    {
      days: 14,
      bytes: 2 * 1024 * 1024
    }
  )
  assert.throws(
    () => light_policy(JSON.stringify({ realness: { light: { days: 0 } } })),
    /days/
  )
})

it('light skips: big files anywhere, old files only in session history', () => {
  const now = Date.parse('2026-10-07T00:00:00Z')
  const listing = {
    [OLD]: { size: 10, updated: '2026-09-01T00:00:00Z' },
    [NEW]: { size: 10, updated: '2026-10-06T00:00:00Z' },
    'vault/plans/old-plan.md': { size: 10, updated: '2025-01-01T00:00:00Z' },
    [BIG]: { size: 5000, updated: '2026-10-06T00:00:00Z' }
  }
  assert.deepEqual(light_skips(listing, { days: 14, bytes: 1000 }, now), [
    OLD,
    BIG
  ])
})

it('a light VM starts with the newest session and leaves notes, old history, and big files in storage, returns none of them, and fetches on demand', async () => {
  const root = join(dir, 'vm')
  const state = join(root, '.pi/agent/state')
  await mkdir(root, { recursive: true })

  const recovered = await recover(
    url,
    () => issue_recovery_pass({ phone, id }, secret),
    root,
    {
      state,
      starter: null
    }
  )
  assert.deepEqual(recovered.light, { skipped: 3 })
  assert.equal(await readFile(join(root, NEW), 'utf8'), '{"type":"session"}\n')
  for (const path of [OLD, BIG, 'vault/plans/p.md'])
    await assert.rejects(readFile(join(root, path)), { code: 'ENOENT' })
  assert.deepEqual(
    [...read_skipped(state)],
    [OLD, BIG, 'vault/plans/p.md'].sort()
  )

  const issue = async () => issue_harness_pass({ phone, id }, secret)
  const { store } = await actor_client({ url, issue, state })
  const nothing = { written: [], deleted: [], refused: [] }
  assert.deepEqual(await return_files({ root, state, store }), nothing)
  for (const path of [OLD, BIG]) {
    await assert.rejects(readFile(join(root, path)), { code: 'ENOENT' })
    assert.ok(
      await storage.get(`people/${phone}/${path}`),
      `${path} stays in storage`
    )
  }

  assert.deepEqual(await fetch_skipped({ root, state, store, path: OLD }), {
    path: OLD,
    fetched: true
  })
  assert.equal(
    await readFile(join(root, OLD), 'utf8'),
    '{"type":"session","old":true}\n'
  )
  assert.deepEqual([...read_skipped(state)], [BIG, 'vault/plans/p.md'].sort())
  assert.deepEqual(await fetch_skipped({ root, state, store, path: OLD }), {
    path: OLD,
    fetched: false
  })

  assert.deepEqual(await return_files({ root, state, store }), nothing)
  assert.equal(
    (await storage.get(`people/${phone}/${OLD}`)).body.toString(),
    '{"type":"session","old":true}\n'
  )
})

it('org plans fetch and load from sync, and returned changes reach the org', async () => {
  const owner = '+14155550146'
  const org = 'orgs/+realness'
  const plan = `${org}/Projects/terminal-start/index.md`
  const archived = `${org}/Archive/Projects/terminal-start.md`
  const note = `${org}/Projects/youtube.md`
  await storage.put(
    `${org}/members.html`,
    members_html({ name: '+realness', founder: { phone: owner } })
  )
  await storage.put(plan, '# Plan\n')
  await storage.put(note, '# Video\n')
  const root = join(dir, 'org-vm')
  const state = join(root, '.pi/agent/state')
  await mkdir(root, { recursive: true })
  const issue = async () => issue_harness_pass({ phone: owner, id }, secret)
  const { store } = await actor_client({ url, issue, state })
  assert.deepEqual(await fetch_skipped({ root, state, store, path: note }), {
    path: note,
    fetched: true
  })
  assert.equal(await readFile(join(root, note), 'utf8'), '# Video\n')
  assert.ok((await read_start_copy(state)).has(note))
  assert.deepEqual(
    await load_folder({
      root,
      state,
      store,
      folder: `/realness/${org}/Projects/terminal-start`
    }),
    { folder: `${org}/Projects/terminal-start`, files: [plan], fetched: 1 }
  )
  assert.equal(await readFile(join(root, plan), 'utf8'), '# Plan\n')
  await mkdir(join(root, archived, '..'), { recursive: true })
  await rename(join(root, plan), join(root, archived))
  assert.deepEqual(await return_files({ root, state, store }), {
    written: [archived],
    deleted: [plan],
    refused: []
  })
  assert.equal((await storage.get(archived)).body.toString(), '# Plan\n')
  assert.equal(await storage.get(plan), null)
  await writeFile(join(root, note), '# Edited\n')
  assert.deepEqual(await return_files({ root, state, store }), {
    written: [note],
    deleted: [],
    refused: []
  })
  assert.equal((await storage.get(note)).body.toString(), '# Edited\n')
})

it('load pulls a whole folder from storage, marks it loaded, and leaves other folders alone', async () => {
  const owner = '+14155550141'
  const prefix = `people/${owner}/`
  const plan = 'vault/Projects/plan/index.md'
  const script = 'vault/Projects/plan/scripts/run.sh'
  const note = 'vault/Notes/n.md'
  const big = 'work/big.bin'
  await storage.put(`${prefix}.ignore`, '')
  await storage.put(
    `${prefix}package.json`,
    JSON.stringify({ realness: { light: { days: 14, bytes: 1000 } } })
  )
  await storage.put(`${prefix}${plan}`, '# Plan\n')
  await storage.put(`${prefix}${script}`, '#!/bin/sh\necho hi\n')
  await storage.put(`${prefix}${note}`, '# Note\n')
  await storage.put(`${prefix}${big}`, randomBytes(2000))
  const root = join(dir, 'load-vm')
  const state = join(root, '.pi/agent/state')
  await mkdir(root, { recursive: true })
  const recovered = await recover(
    url,
    () => issue_recovery_pass({ phone: owner, id }, secret),
    root,
    { state, starter: null }
  )
  assert.deepEqual(recovered.light, { skipped: 4 })
  const issue = async () => issue_harness_pass({ phone: owner, id }, secret)
  const { store } = await actor_client({ url, issue, state })
  assert.equal(folder_name('/realness/vault/Projects/'), 'vault/Projects')
  assert.deepEqual(
    await load_folder({ root, state, store, folder: 'vault/Projects/' }),
    {
      folder: 'vault/Projects',
      files: [plan, script].sort(),
      fetched: 2
    }
  )
  assert.equal(await readFile(join(root, plan), 'utf8'), '# Plan\n')
  assert.equal(
    await readFile(join(root, script), 'utf8'),
    '#!/bin/sh\necho hi\n'
  )
  assert.deepEqual([...read_skipped(state)], [big, note].sort())
  assert.deepEqual([...read_loaded(state)], ['vault/Projects'])
  const started = await read_start_copy(state)
  assert.ok(started.has(plan) && started.has(script))
  assert.deepEqual(
    await load_folder({ root, state, store, folder: 'vault/Projects' }),
    {
      folder: 'vault/Projects',
      files: [],
      fetched: 0
    }
  )
  await assert.rejects(readFile(join(root, note)), { code: 'ENOENT' })
  assert.ok(await storage.get(`${prefix}${note}`))
  assert.deepEqual(await return_files({ root, state, store }), {
    written: [],
    deleted: [],
    refused: []
  })
  await assert.rejects(
    load_folder({ root, state, store, folder: '' }),
    /usage: realness load/
  )
})

it('a fetched skipped file keeps its edit and sync stores it', async () => {
  const owner = '+14155550147'
  const prefix = `people/${owner}/`
  const note = 'vault/Notes/plan.md'
  await storage.put(`${prefix}.ignore`, '')
  await storage.put(
    `${prefix}package.json`,
    JSON.stringify({ realness: { light: { days: 14, bytes: 1000 } } })
  )
  await storage.put(`${prefix}${note}`, '# Plan\n')
  const root = join(dir, 'write-vm')
  const state = join(root, '.pi/agent/state')
  await mkdir(root, { recursive: true })
  const recovered = await recover(
    url,
    () => issue_recovery_pass({ phone: owner, id }, secret),
    root,
    { state, starter: null }
  )
  assert.deepEqual(recovered.light, { skipped: 1 })
  const issue = async () => issue_harness_pass({ phone: owner, id }, secret)
  const { store } = await actor_client({ url, issue, state })
  assert.deepEqual(await fetch_skipped({ root, state, store, path: note }), {
    path: note,
    fetched: true
  })
  await writeFile(join(root, note), '# Edited\n')
  assert.deepEqual(await return_files({ root, state, store }), {
    written: [note],
    deleted: [],
    refused: []
  })
  assert.equal(
    (await storage.get(`${prefix}${note}`)).body.toString(),
    '# Plan\n'
  )
  const held = `${prefix}quarantine/${id}/${note}`
  assert.equal((await storage.get(held)).body.toString(), '# Edited\n')
  const waiting = (
    await storage.get(`${prefix}quarantine/Waiting.html`)
  ).body.toString()
  assert.match(waiting, /itemprop="path">vault\/Notes\/plan\.md</)
  assert.match(waiting, /itemprop="action">write</)
})
