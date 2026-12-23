import { store_of } from '#root/src/can/store.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile
} from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { version_sync } from '#root/src/files/version-node.js'
import { after, before, it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { rights } from '#root/src/sync/rights.js'
import {
  issue_harness_pass,
  issue_recovery_pass
} from '#root/src/sign-on/node/recovery-pass.js'
import { actor_client } from '#root/src/harness/actor.js'
import { return_files } from '#root/src/harness/return.js'
import { turn_end, turn_start } from '#root/src/harness/turns.js'
import { sync_service } from '#root/src/sync/server.js'
import { recover } from '#root/src/harness/recover.js'
import { fetch_skipped } from '#root/src/harness/light.js'

const secret = 'recover-test-secret-at-least-thirty-two-bytes'
const phone = '+14155550123'
const id = 'a-abcdef123456'
const whole_phone = '+14155550124'
const dir = new URL(
  `../../../../artifacts/realness/recover-${randomUUID()}/`,
  import.meta.url
).pathname
const hash = text => createHash('sha256').update(text).digest('hex')
let storage, server, url

before(async () => {
  storage = store_of(disk(join(dir, 'bucket')))
  const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
  const call = {
    type: 'message',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'doc.md',
            edits: [{ oldText: 'body', newText: 'BODY' }]
          }
        }
      ]
    }
  }
  await put('.pi/agent/sessions/s.jsonl', `${JSON.stringify(call)}\n`)
  await put(
    'vault/plans/p.md',
    '# P\n\n## Syncs\n\n- work/notes\n- artifacts\n- .obsidian\n- .smart-env\n'
  )
  await put('plans/p.md', '# Old\n\n## Syncs\n\n- work/other\n')
  await put('artifacts/preview.txt', 'old artifact')
  await put('work/notes/artifacts/result.svg', 'old nested artifact')
  for (const folder of ['.obsidian', '.smart-env']) {
    await put(`${folder}/config.json`, 'old config')
    await put(`work/notes/nested/${folder}/index.bin`, 'old index')
  }
  await put('custom/projects/p.md', '# P\n\n## Syncs\n\n- work/configured\n')
  await put('work/configured/note.md', 'configured plans')
  await put('work/notes/doc.md', 'title\nbody\n')
  await put('work/other/skip.md', 'not declared')
  await put('vault/limited.md', 'only for a limited actor')
  await put('vault/95% Of Your Problems.md', 'percentage note')
  await put(
    '.pi/agent/deferred.json',
    JSON.stringify({
      'work/notes/doc.md': {
        base_sha: version_sync('title\nbody\n'),
        target_sha: version_sync('title\nBODY\n'),
        calls: [{ session: 's.jsonl', tool_call: 'c1' }]
      }
    })
  )
  await storage.put(`people/${whole_phone}/.ignore`, '')
  await storage.put(
    `people/${whole_phone}/package.json`,
    JSON.stringify({ realness: { plans: 'vault/plans' } })
  )
  await storage.put(`people/${whole_phone}/vault/plans/p.md`, '# Whole\n')
  await storage.put(
    `people/${whole_phone}/vault/95% Of Your Problems.md`,
    'actual note'
  )
  await storage.put(
    `people/${whole_phone}/vault/.obsidian/config.json`,
    'local only'
  )
  await storage.put(
    `people/${whole_phone}/vault/.smart-env/index.bin`,
    'local only'
  )
  await storage.put(`people/${whole_phone}/artifacts/preview.txt`, 'local only')
  await storage.put(`people/${whole_phone}/posters/a.svg`, '<svg/>')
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

const run = async (root, passes) => {
  await mkdir(root, { recursive: true })
  return recover(url, () => passes.shift(), root)
}

it('vault session settings survive whole and listed recovery', async () => {
  for (const whole of [false, true]) {
    const owner = whole ? '+14155550130' : '+14155550131'
    const prefix = `people/${owner}/`
    const body =
      JSON.stringify({
        type: 'session',
        id: 'vault-session',
        cwd: '/realness'
      }) + '\n'
    await storage.put(
      `${prefix}package.json`,
      JSON.stringify({ realness: { sessions: 'vault/Sessions' } })
    )
    if (whole) await storage.put(`${prefix}.ignore`, '')
    await storage.put(`${prefix}vault/Sessions/s.jsonl`, body)
    const stored = new Date('2026-01-02T03:04:05Z')
    await utimes(
      join(dir, 'bucket', `${prefix}vault/Sessions/s.jsonl.gz`),
      stored,
      stored
    )
    const root = join(dir, `vault-${whole}`)
    await run(root, [issue_recovery_pass({ phone: owner, id }, secret)])
    assert.equal(
      await readFile(join(root, 'vault/Sessions/s.jsonl'), 'utf8'),
      body
    )
    assert.equal(
      (await stat(join(root, 'vault/Sessions/s.jsonl'))).mtimeMs,
      stored.getTime()
    )
    await assert.rejects(readFile(join(root, '.pi/agent/sessions/s.jsonl')), {
      code: 'ENOENT'
    })
  }
})

it('a fresh actor pulls the files with pending edits and replays them', async () => {
  const root = join(dir, 'full')
  const [, applied] = await run(root, [
    issue_recovery_pass({ phone, id }, secret)
  ])
  assert.deepEqual(applied, ['work/notes/doc.md'])
  assert.equal(
    await readFile(join(root, 'work/notes/doc.md'), 'utf8'),
    'title\nBODY\n'
  )
  await assert.rejects(readFile(join(root, 'work/other/skip.md')), {
    code: 'ENOENT'
  })
  await assert.rejects(readFile(join(root, 'artifacts/preview.txt')), {
    code: 'ENOENT'
  })
  await assert.rejects(
    readFile(join(root, 'work/notes/artifacts/result.svg')),
    { code: 'ENOENT' }
  )
  for (const folder of ['.obsidian', '.smart-env']) {
    await assert.rejects(readFile(join(root, folder, 'config.json')), {
      code: 'ENOENT'
    })
    await assert.rejects(
      readFile(join(root, 'work/notes/nested', folder, 'index.bin')),
      {
        code: 'ENOENT'
      }
    )
  }
})

it('whole-harness recovery starts with the start set; notes wait in storage', async () => {
  const root = join(dir, 'whole')
  const [, applied] = await run(root, [
    issue_recovery_pass({ phone: whole_phone, id }, secret)
  ])
  assert.deepEqual(applied, [])
  assert.ok(await readFile(join(root, 'package.json'), 'utf8'))
  for (const path of [
    'vault/95% Of Your Problems.md',
    'vault/plans/p.md',
    'vault/.obsidian/config.json',
    'vault/.smart-env/index.bin',
    'artifacts/preview.txt',
    'posters/a.svg'
  ])
    await assert.rejects(readFile(join(root, path)), { code: 'ENOENT' })
})

it('whole recovery reads file stats without the full metadata walk', async () => {
  const root = join(dir, 'stats-vm')
  const urls = []
  await recover(
    url,
    () => issue_recovery_pass({ phone: whole_phone, id }, secret),
    root,
    {
      fetcher: (address, options) => {
        urls.push(String(address))
        return fetch(address, options)
      }
    }
  )
  assert.ok(urls.some(address => address.includes('deep=stats')))
  assert.ok(!urls.some(address => address.includes('deep=meta')))
})

it('v7: a limited actor restores a percentage filename', async () => {
  const root = join(dir, 'percentage')
  const path = 'vault/95% Of Your Problems.md'
  const [count] = await run(root, [
    issue_recovery_pass({ phone, id, paths: [path] }, secret)
  ])
  assert.equal(count, 1)
  assert.equal(await readFile(join(root, path), 'utf8'), 'percentage note')
})

it("starter updates preserve a managed file's pending session edits", async () => {
  const phone = '+14155550125'
  const root = join(dir, 'starter-pending')
  const directory = join(dir, 'starter-distribution')
  const original = 'title\nbody\n'
  const target = 'title\nBODY\n'
  const latest = 'new title\nbody\n'
  const old_manifest = {
    version: hash('old starter'),
    files: { 'skill.md': hash(original) }
  }
  const next_manifest = {
    version: hash('new starter'),
    files: { 'skill.md': hash(latest) }
  }
  await mkdir(directory, { recursive: true })
  await mkdir(root, { recursive: true })
  await mkdir(join(directory, '.pi'), { recursive: true })
  await writeFile(
    join(directory, '.pi/starter.json'),
    JSON.stringify(next_manifest)
  )
  await writeFile(join(directory, 'skill.md'), latest)
  await writeFile(join(root, 'skill.md'), latest)
  const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
  await put('.ignore', '')
  await put('.pi/starter.json', JSON.stringify(old_manifest))
  await put('skill.md', original)
  const call = {
    message: {
      content: [
        {
          type: 'toolCall',
          name: 'edit',
          id: 'pending',
          arguments: { edits: [{ oldText: 'body', newText: 'BODY' }] }
        }
      ]
    }
  }
  await put('.pi/agent/sessions/s.jsonl', JSON.stringify(call) + '\n')
  await put(
    '.pi/agent/deferred.json',
    JSON.stringify({
      'skill.md': {
        base_sha: version_sync(original),
        target_sha: version_sync(target),
        calls: [{ session: 's.jsonl', tool_call: 'pending' }]
      }
    })
  )
  const [, applied] = await recover(
    url,
    () => issue_recovery_pass({ phone, id }, secret),
    root,
    {
      starter: directory
    }
  )
  assert.deepEqual(applied, ['skill.md'])
  assert.equal(await readFile(join(root, 'skill.md'), 'utf8'), target)
})

it('an expired pass renews once', async () => {
  const expired = issue_recovery_pass(
    { phone, id },
    secret,
    Date.now() - 600_000
  )
  const [count] = await run(join(dir, 'renew'), [
    expired,
    issue_recovery_pass({ phone, id }, secret)
  ])
  assert.ok(count > 0)
})

it('a limited actor pulls only its paths', async () => {
  const root = join(dir, 'limited')
  const [count, applied] = await run(root, [
    issue_recovery_pass({ phone, id, paths: ['vault/limited.md'] }, secret)
  ])
  assert.equal(count, 1)
  assert.deepEqual(applied, [])
  assert.equal(
    await readFile(join(root, 'vault/limited.md'), 'utf8'),
    'only for a limited actor'
  )
  await assert.rejects(readFile(join(root, '.pi/agent/sessions/s.jsonl')), {
    code: 'ENOENT'
  })
})

// gz2c: the store carries a person's own files, never the program. A starter
// file the store lacks was never uploaded, not deleted, so recovery keeps it.
it('recovery lays shipped code back when the saved harness never carried it', async () => {
  const phone = '+14155550126'
  const root = join(dir, 'starter-deleted')
  const directory = join(dir, 'starter-deleted-distribution')
  const stock = '#!/bin/sh\necho pi\n'
  const skill = '# critic\n'
  const manifest = {
    version: hash('starter'),
    files: {
      '.pi/bin/pi': hash(stock),
      'skills/critic/SKILL.md': hash(skill)
    }
  }
  for (const folder of [directory, root]) {
    await mkdir(join(folder, '.pi/bin'), { recursive: true })
    await writeFile(join(folder, '.pi/bin/pi'), stock)
    await mkdir(join(folder, 'skills/critic'), { recursive: true })
    await writeFile(join(folder, 'skills/critic/SKILL.md'), skill)
  }
  await chmod(join(directory, '.pi/bin/pi'), 0o755)
  await mkdir(join(directory, '.pi'), { recursive: true })
  await writeFile(join(directory, '.pi/starter.json'), JSON.stringify(manifest))
  const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
  await put('.ignore', '')
  await put('.pi/starter.json', JSON.stringify(manifest))
  const recovered = await recover(
    url,
    () => issue_recovery_pass({ phone, id }, secret),
    root,
    {
      starter: directory
    }
  )
  assert.equal(await readFile(join(root, '.pi/bin/pi'), 'utf8'), stock)
  assert.equal((await stat(join(root, '.pi/bin/pi'))).mode & 0o777, 0o755)
  assert.equal(
    await readFile(join(root, 'skills/critic/SKILL.md'), 'utf8'),
    skill
  )
  assert.ok(recovered.relaid.includes('.pi/bin/pi'))
})

// gz2c: starter files are baseline and never sync, so only a personal file
for (const [name, gone] of [['a personal file', 'vault/notes/gone.md']])
  it(`deleting ${name} in the first turn after recovery returns a delete to quarantine`, async () => {
    const phone = '+14155550127'
    const root = join(dir, `first-turn-${phone.slice(-2)}`)
    const state = join(root, '.pi/agent/state')
    const starter = join(dir, `first-turn-starter-${phone.slice(-2)}`)
    const stock = '# critic\n'
    const manifest = {
      version: hash('starter'),
      files: { 'skills/critic/SKILL.md': hash(stock) }
    }
    for (const folder of [starter, root]) {
      await mkdir(join(folder, 'skills/critic'), { recursive: true })
      await writeFile(join(folder, 'skills/critic/SKILL.md'), stock)
    }
    await mkdir(join(starter, '.pi'), { recursive: true })
    await writeFile(join(starter, '.pi/starter.json'), JSON.stringify(manifest))
    const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
    await put('.ignore', 'artifacts/\n')
    await put('.pi/starter.json', JSON.stringify(manifest))
    await put('skills/critic/SKILL.md', stock)
    await put('vault/notes/gone.md', 'delete me\n')
    await put('vault/notes/kept.md', 'keep me\n')
    await recover(url, () => issue_recovery_pass({ phone, id }, secret), root, {
      state,
      starter
    })
    const { store } = await actor_client({
      url,
      state,
      issue: async () => issue_harness_pass({ phone, id }, secret)
    })
    for (const path of [gone, 'vault/notes/kept.md'])
      await fetch_skipped({ root, state, store, path })
    await turn_start({ root, state, session: 's.jsonl' })
    await rm(join(root, gone))
    await turn_end({ root, state, session: 's.jsonl', turn: 0 })
    const report = await return_files({ root, state, store })
    assert.deepEqual(report.deleted, [gone])
    assert.deepEqual(report.written, [])
    assert.ok(await storage.get(`people/${phone}/${gone}`))
    assert.equal(
      await readFile(join(root, 'vault/notes/kept.md'), 'utf8'),
      'keep me\n'
    )
  })

it('k6: a fresh actor pulls only the newest session, and no sealed months', async () => {
  const owner = '+14155550132'
  const prefix = `people/${owner}/`
  // Month names come from the clock, so derive them instead of pinning a date.
  const now = new Date()
  const current_month = now.toISOString().slice(0, 7)
  const earlier = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 6)
  )
  const past_month = earlier.toISOString().slice(0, 7)
  const sealed = `${past_month}.turns.html.gz`
  const past_session = `${past_month}-06T02-00-00-000Z_abcdef.html`
  const current_session = `${current_month}-20T02-00-00-000Z_abcdef.html`
  await storage.put(`${prefix}.ignore`, '')
  await storage.put(
    `${prefix}package.json`,
    JSON.stringify({ realness: { sessions: 'vault/Sessions' } })
  )
  await storage.put(`${prefix}vault/.memory/turns/${sealed}`, 'sealed earlier')
  await storage.put(`${prefix}vault/Sessions/${past_session}`, 'old session')
  await storage.put(
    `${prefix}vault/Sessions/${current_session}`,
    'current session'
  )
  const root = join(dir, 'months')
  await run(root, [issue_recovery_pass({ phone: owner, id }, secret)])
  await assert.rejects(readFile(join(root, '.pi/agent/memory/turns', sealed)), {
    code: 'ENOENT'
  })
  assert.equal(
    gunzipSync(
      await readFile(join(root, 'vault/Sessions', `${current_session}.gz`))
    ).toString(),
    'current session'
  )
  await assert.rejects(
    readFile(join(root, 'vault/Sessions', `${past_session}.gz`)),
    {
      code: 'ENOENT'
    }
  )
})

it('recovery never writes a path this machine keeps as the main copy', async () => {
  const keep_phone = '+14155550141'
  const put = (path, body) => storage.put(`people/${keep_phone}/${path}`, body)
  await put('vault/plans/p.md', '# P\n\n## Syncs\n\n- vault\n- work/notes\n')
  await put('vault/Areas/garden.md', 'from the store')
  const root = join(dir, 'keep-local')
  await mkdir(join(root, 'vault/Areas'), { recursive: true })
  await writeFile(join(root, 'vault/Areas/garden.md'), 'the main copy')
  await mkdir(join(root, 'vault/plans'), { recursive: true })
  await writeFile(
    join(root, 'vault/plans/p.md'),
    '# P\n\n## Syncs\n\n- vault\n- work/notes\n'
  )
  await mkdir(root, { recursive: true })
  await recover(
    url,
    async () => issue_recovery_pass({ phone: keep_phone, id }, secret),
    root,
    {
      keep_local: ['vault']
    }
  )
  assert.equal(
    await readFile(join(root, 'vault/Areas/garden.md'), 'utf8'),
    'the main copy'
  )
})

it('recovery does not lay starter program files over a live read-only mount', async () => {
  const mount_phone = '+14155550142'
  const root = join(dir, 'keep-live')
  const starter = join(dir, 'keep-live-distribution')
  const settings = JSON.stringify({ realness: { plans: 'vault/Projects' } })
  await mkdir(join(starter, '.pi/bin/plans'), { recursive: true })
  await writeFile(join(starter, 'package.json'), settings)
  await writeFile(join(starter, '.pi/bin/plans/suggest-links.js'), '// live')
  await writeFile(
    join(starter, '.pi/starter.json'),
    JSON.stringify({
      version: hash('starter'),
      files: {
        'package.json': hash(settings),
        '.pi/bin/plans/suggest-links.js': hash('// live')
      }
    })
  )
  await mkdir(root, { recursive: true })
  await recover(
    url,
    async () => issue_recovery_pass({ phone: mount_phone, id }, secret),
    root,
    { starter, keep_local: ['.pi/bin'] }
  )
  await assert.rejects(readFile(join(root, '.pi/bin/plans/suggest-links.js')), {
    code: 'ENOENT'
  })
})

it("a fresh actor reads the starter's settings: sessions land packed where package.json says", async () => {
  const phone = '+14155550126'
  const root = join(dir, 'starter-settings')
  const directory = join(dir, 'starter-settings-distribution')
  const settings = JSON.stringify({ realness: { sessions: 'vault/Sessions' } })
  await mkdir(join(directory, '.pi'), { recursive: true })
  await writeFile(join(directory, 'package.json'), settings)
  await writeFile(
    join(directory, '.pi/starter.json'),
    JSON.stringify({
      version: hash('starter'),
      files: { 'package.json': hash(settings) }
    })
  )
  const put = (path, body) => storage.put(`people/${phone}/${path}`, body)
  await put('.ignore', '')
  const html = '<!doctype html><html><body>session</body></html>'
  await put(
    `vault/Sessions/${new Date().toISOString().slice(0, 7)}-01.html`,
    html
  )
  await recover(url, () => issue_recovery_pass({ phone, id }, secret), root, {
    starter: directory
  })
  const names = await readdir(join(root, 'vault/Sessions'))
  assert.deepEqual(names, [
    `${new Date().toISOString().slice(0, 7)}-01.html.gz`
  ])
  assert.equal(
    gunzipSync(
      await readFile(join(root, 'vault/Sessions', names[0]))
    ).toString(),
    html
  )
})

it('recovery pulls no artifacts path, even below a named folder', async () => {
  const owner = '+14155550148'
  const prefix = `people/${owner}/`
  await storage.put(`${prefix}.ignore`, '')
  await storage.put(`${prefix}package.json`, JSON.stringify({ realness: {} }))
  await storage.put(`${prefix}artifacts/preview.txt`, 'old artifact')
  await storage.put(`${prefix}work/notes/doc.md`, 'note')
  await storage.put(
    `${prefix}work/notes/artifacts/result.svg`,
    'nested artifact'
  )
  assert.throws(
    () =>
      issue_recovery_pass(
        { phone: owner, id, paths: ['artifacts/preview.txt'] },
        secret
      ),
    /bad path limit/
  )
  const cases = [
    ['artifacts-whole', undefined, null],
    ['artifacts-limited', ['work/notes'], 'doc']
  ]
  for (const [name, paths, kept] of cases) {
    const root = join(dir, name)
    const urls = []
    const [count] = await recover(
      url,
      () =>
        issue_recovery_pass(
          { phone: owner, id, ...(paths && { paths }) },
          secret
        ),
      root,
      {
        fetcher: (address, options) => {
          urls.push(String(address))
          return fetch(address, options)
        }
      }
    )
    assert.ok(urls.length > 0)
    assert.ok(
      urls.every(
        address => !decodeURIComponent(address).split('/').includes('artifacts')
      )
    )
    if (kept) {
      assert.equal(count, 1)
      assert.equal(
        await readFile(join(root, `work/notes/${kept}.md`), 'utf8'),
        'note'
      )
    } else assert.ok(count > 0)
    await assert.rejects(readFile(join(root, 'artifacts/preview.txt')), {
      code: 'ENOENT'
    })
    await assert.rejects(
      readFile(join(root, 'work/notes/artifacts/result.svg')),
      {
        code: 'ENOENT'
      }
    )
  }
})
