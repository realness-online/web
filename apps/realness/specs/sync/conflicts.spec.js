import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, it } from 'node:test'
import { item_html, read_items } from '#root/lib/items.js'
import { out_path } from '#root/lib/output.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { conflicts_path } from '#root/src/files/conflicts.js'
import { issue_harness_pass } from '#root/src/sign-on/node/recovery-pass.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'

const secret = 'conflicts-test-secret-at-least-thirty-two-bytes!'
const issuer = dev_issuer()
const phone = '+15555550100'
const actor_id = 'a-0123456789ab'
const dir = out_path(`conflicts-service-${random_uuid()}`)
const root = join(dir, 'harness')
const state = join(root, '.pi/agent/state')
const conflict = {
  file: 'vault/note.md',
  copy: 'vault/note.conflict.md',
  found: '2026-12-16T10:00:00.000Z',
  was: 'base-version',
  here: 'mac-version',
  there: 'cloud-version'
}
let server
let url

before(async () => {
  await mkdir(join(root, 'vault'), { recursive: true })
  await mkdir(state, { recursive: true })
  await write_file(join(root, conflict.file), 'mine\n')
  await write_file(join(root, conflict.copy), 'theirs\n')
  await write_file(
    conflicts_path(state),
    item_html('sync-conflict', conflict) +
      item_html('sync-conflict', {
        ...conflict,
        file: '/AGENTS.conflict.md',
        copy: '/AGENTS.conflict.md'
      })
  )
  const storage = store_of(disk(join(dir, 'bucket')))
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    halo_pass_secret: secret,
    conflicts: { state, root, owner: phone },
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  await new Promise(done => server.close(done))
  await rm(dir, { recursive: true, force: true })
})

const actor = {
  authorization: `Bearer ${issue_harness_pass({ phone, id: actor_id }, secret)}`
}
const person = { authorization: `Bearer ${issuer.token(phone)}` }

it('the person lists conflicts and reads both copies', async () => {
  assert.equal(
    (await fetch(`${url}/v1/conflicts`, { headers: actor })).status,
    401
  )
  const listed = await fetch(`${url}/v1/conflicts`, { headers: person })
  assert.equal(listed.status, 200)
  const [found] = read_items(await listed.text(), 'sync-conflict')
  assert.equal(found.file, conflict.file)
  assert.equal(found.copy, conflict.copy)
  const query = new URLSearchParams({
    file: conflict.file,
    copy: conflict.copy
  })
  const preview = await fetch(`${url}/v1/conflicts/preview?${query}`, {
    headers: person
  })
  assert.equal(preview.status, 200)
  const sides = read_items(await preview.text(), 'conflict-side')
  assert.deepEqual(
    Object.fromEntries(sides.map(side => [side.side, side.text])),
    { mine: 'mine\n', theirs: 'theirs\n' }
  )
})

it('only the person resolves a conflict, and the page clears it', async () => {
  const body = JSON.stringify({
    file: conflict.file,
    copy: conflict.copy,
    choice: 'theirs'
  })
  const denied = await fetch(`${url}/v1/conflicts/resolve`, {
    method: 'POST',
    headers: { ...actor, 'content-type': 'application/json' },
    body
  })
  assert.equal(denied.status, 401)
  const saved = await fetch(`${url}/v1/conflicts/resolve`, {
    method: 'POST',
    headers: { ...person, 'content-type': 'application/json' },
    body
  })
  assert.equal(saved.status, 200)
  assert.equal(await read_file(join(root, conflict.file), 'utf8'), 'theirs\n')
  await assert.rejects(read_file(join(root, conflict.copy), 'utf8'))
  const listed = await fetch(`${url}/v1/conflicts`, { headers: person })
  assert.deepEqual(read_items(await listed.text(), 'sync-conflict'), [])
})
