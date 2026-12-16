/**
 * j1: a sync stopped mid-batch resumes from a journal beside the record.
 * Completed changes are not repeated; every local change lands once.
 */
import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { after, before, it } from 'node:test'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { client } from '#root/src/files/client.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { out_path } from '#root/lib/output.js'

const PHONE = '+15555550100'
const root = out_path(`journal-test-${random_uuid()}/`)
const issuer = dev_issuer()
const storage = store_of(disk(join(root, 'bucket')))
let server
let url

before(async () => {
  process.env.PI_SESSION_READER = resolve(
    import.meta.dirname,
    '../../../../.pi/runtime/node_modules/@earendil-works/pi-coding-agent/dist/session-read.js'
  )
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  server.close()
  await rm(root, { recursive: true, force: true })
})

it('j1: a sync stopped mid-batch resumes and each change lands once', async t => {
  const dir = join(root, `run-${random_uuid()}`)
  const local = join(dir, 'local')
  const state = join(dir, 'state')
  await mkdir(local, { recursive: true })
  for (const name of ['a.md', 'b.md', 'c.md', 'd.md'])
    await write_file(join(local, name), `${name}\n`)

  const token = issuer.token(PHONE)
  const puts = new Map()
  let stop = true
  let attempts = 0
  const fetcher = async (target, options = {}) => {
    if (options.method === 'PUT' && stop) {
      attempts += 1
      if (attempts > 2) throw new Error('offline')
    }
    const response = await fetch(target, options)
    if (options.method === 'PUT' && response.ok) {
      const path = decodeURIComponent(new URL(target).pathname)
      puts.set(path, (puts.get(path) ?? 0) + 1)
    }
    return response
  }
  const make = fetcher =>
    client({ state, trash: join(dir, 'trash'), url, token, fetcher })
  const folder_id = random_uuid()
  const remote = `can://~/journal/${folder_id}/`
  const prefix = `people/${PHONE}/journal/${folder_id}/`

  await assert.rejects(
    make(fetcher).sync(local, remote, { concurrency: 1 }),
    /offline/
  )
  assert.equal(attempts, 3)
  const journals = (await readdir(join(state, 'sync'))).filter(name =>
    name.endsWith('.journal.html')
  )
  assert.equal(journals.length, 1)
  const html = await read_file(join(state, 'sync', journals[0]), 'utf8')
  assert.match(html, /sync-step/)
  assert.equal((html.match(/status">pending/g) ?? []).length, 2)

  stop = false
  const report = await make(fetcher).sync(local, remote, { concurrency: 1 })
  assert.equal(report.pushed.length, 2)
  for (const name of ['a.md', 'b.md', 'c.md', 'd.md']) {
    const landed = await storage.get(`${prefix}${name}`)
    assert.equal(landed?.body.toString(), `${name}\n`)
  }
  for (const [path, count] of puts) assert.equal(count, 1, path)
  assert.equal(puts.size, 4)
  assert.equal(
    (await readdir(join(state, 'sync'))).filter(name =>
      name.endsWith('.journal.html')
    ).length,
    0
  )
})
