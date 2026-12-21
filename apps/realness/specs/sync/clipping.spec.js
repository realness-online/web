/** Filing a waiting clipping from the dashboard: list it, pick a folder, move it. */
import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { out_path } from '#root/lib/output.js'
import { dev_issuer } from '../../src/sync/dev-token.js'
import { rights } from '../../src/sync/rights.js'
import { sync_service } from '../../src/sync/server.js'

const A = '+15555550100'
const dir = out_path(`clipping-test-${randomUUID()}`)
const issuer = dev_issuer()
const storage = store_of(disk(dir))
let server
let base

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put(
    'people/+15555550100/vault/Resources/AI/News/:feed.md',
    '# News\n'
  )
  await storage.put(
    'people/+15555550100/vault/Resources/Art/:feed.md',
    '# Art\n'
  )
  await storage.put(
    'people/+15555550100/vault/Areas/Music/logue/Synth.md',
    '# Synth\n'
  )
  await storage.put(
    `people/${A}/vault/Clippings/Bend.md`,
    `---
itemid: "/+16282281824/sources/1797352417375"
created: 2026-12-15T10:00:00-08:00
title: "Bend: a parallel language"
source: "https://example.com/bend"
tags:
  - "clippings"
---
\`\`\`cardlink
url: https://example.com/bend
title: "Bend: a parallel language"
description: "A language for parallel computing."
\`\`\`
`
  )
  await storage.put(
    `people/${A}/vault/Projects/graph-memory/clippings-sort.html`,
    '<article><span itemprop="name">Bend: a parallel language</span><span itemprop="file">Clippings/Bend.md</span><span itemprop="folder">Resources/AI/News</span><span itemprop="confidence">0.72</span><span itemprop="kind">article</span><span itemprop="status">ask</span></article>'
  )
  server = sync_service({
    storage,
    rights: rights(storage),
    project: issuer.project,
    certs: issuer.certs,
    origins: ['https://realness.example'],
    log: () => {}
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const as = phone => ({ authorization: `Bearer ${issuer.token(phone)}` })

it('a person lists a clipping with its folder and files it by hand', async () => {
  assert.equal((await fetch(`${base}/v1/vault/clippings`)).status, 401)
  const list = await fetch(`${base}/v1/vault/clippings`, { headers: as(A) })
  assert.equal(list.status, 200)
  const html = await list.text()
  assert.match(html, /data-count="1"/)
  assert.match(html, /<span itemprop="name">Bend: a parallel language<\/span>/)
  assert.match(
    html,
    /<span itemprop="url">https:\/\/example\.com\/bend<\/span>/
  )
  assert.match(html, /<span itemprop="folder">Resources\/AI\/News<\/span>/)
  assert.match(html, /<span itemprop="confidence">0.72<\/span>/)
  assert.match(html, /<li>Resources\/Art<\/li>/)
  assert.match(html, /<li>Resources\/AI\/News<\/li>/)

  const filed = await fetch(`${base}/v1/vault/clippings/file`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({
      path: 'Clippings/Bend.md',
      folder: 'Resources/AI/News',
      kind: 'article'
    })
  })
  assert.equal(filed.status, 204)
  assert.equal(
    (
      await fetch(`${base}/people/${A}/vault/Clippings/Bend.md`, {
        headers: as(A)
      })
    ).status,
    404
  )
  const moved = await fetch(
    `${base}/people/${A}/vault/Resources/AI/News/Bend.md`,
    {
      headers: as(A)
    }
  )
  assert.equal(moved.status, 200)
  const text = await moved.text()
  assert.match(text, /itemid: "\/\+16282281824\/sources\/1797352417375"/)
  assert.match(text, /^kind: article$/m)
  assert.match(text, /^  - "AI"$/m)
  assert.match(text, /^  - "clippings"$/m)

  const empty = await (
    await fetch(`${base}/v1/vault/clippings`, { headers: as(A) })
  ).text()
  assert.match(empty, /data-count="0"/)
})

it('a clipping cannot move outside Clippings or into an unknown folder', async () => {
  const before = await fetch(`${base}/v1/vault/clippings`, { headers: as(A) })
  assert.equal(before.status, 200)
  await storage.put(`people/${A}/vault/Clippings/Other.md`, '# Other\n')
  await storage.put(
    `people/${A}/vault/Clippings/Ends with a period..md`,
    '# Period\n'
  )
  const period = await fetch(`${base}/v1/vault/clippings/file`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({
      path: 'Clippings/Ends with a period..md',
      folder: 'Resources/Art'
    })
  })
  assert.equal(period.status, 204)
  for (const body of [
    { path: '../Projects/x.md', folder: 'Resources/AI/News' },
    { path: 'Clippings/Other.md', folder: 'Resources/Nowhere' },
    { path: 'Clippings/Other.md', folder: 'Resources/../Projects' }
  ]) {
    const response = await fetch(`${base}/v1/vault/clippings/file`, {
      method: 'POST',
      headers: { ...as(A), 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
    assert.equal(response.status, 400)
  }
})

it('undo moves a filed clipping back to Clippings and drops the filed tag and kind', async () => {
  await storage.put(
    `people/${A}/vault/Clippings/Undo.md`,
    `---
itemid: "/+1/sources/9"
title: "Undo me"
tags:
  - "clippings"
---
Body.
`
  )
  const filed = await fetch(`${base}/v1/vault/clippings/file`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'Clippings/Undo.md', folder: 'Resources/Art' })
  })
  assert.equal(filed.status, 204)
  const undone = await fetch(`${base}/v1/vault/clippings/unfile`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'Resources/Art/Undo.md' })
  })
  assert.equal(undone.status, 200)
  assert.deepEqual(await undone.json(), { path: 'Clippings/Undo.md' })
  const back = await fetch(`${base}/people/${A}/vault/Clippings/Undo.md`, {
    headers: as(A)
  })
  assert.equal(back.status, 200)
  const text = await back.text()
  assert.match(text, /itemid: "\/\+1\/sources\/9"/)
  assert.doesNotMatch(text, /^kind:/m)
  assert.doesNotMatch(text, /"Art"/)
  assert.equal(
    (
      await fetch(`${base}/people/${A}/vault/Resources/Art/Undo.md`, {
        headers: as(A)
      })
    ).status,
    404
  )
  const bad = await fetch(`${base}/v1/vault/clippings/unfile`, {
    method: 'POST',
    headers: { ...as(A), 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'Clippings/Undo.md' })
  })
  assert.equal(bad.status, 400)
})

it('a clipping files into an Area folder and undo brings it back', async () => {
  await storage.put(`people/${A}/vault/Clippings/Knob.md`, '# Knob\n')
  const list = await (
    await fetch(`${base}/v1/vault/clippings`, { headers: as(A) })
  ).text()
  assert.match(list, /<li>Areas\/Music</)
  assert.doesNotMatch(list, /<li>Areas\/Music\/logue</)
  const post = (route, body) =>
    fetch(`${base}/v1/vault/clippings/${route}`, {
      method: 'POST',
      headers: { ...as(A), 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  const deep = await post('file', {
    path: 'Clippings/Knob.md',
    folder: 'Areas/Music/logue'
  })
  assert.equal(deep.status, 400)
  const filed = await post('file', {
    path: 'Clippings/Knob.md',
    folder: 'Areas/Music'
  })
  assert.equal(filed.status, 204)
  const moved = await fetch(`${base}/people/${A}/vault/Areas/Music/Knob.md`, {
    headers: as(A)
  })
  assert.equal(moved.status, 200)
  assert.match(await moved.text(), /^  - "Music"$/m)
  const undone = await post('unfile', { path: 'Areas/Music/Knob.md' })
  assert.ok(undone.status < 300)
})
