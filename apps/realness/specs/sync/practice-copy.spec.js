import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { randomUUID as random_uuid } from 'node:crypto'
import { disk } from '#root/src/can/disk.js'
import { practice_copy, read_only } from '#root/src/sync/practice-copy.js'
import { out_path } from '#root/lib/output.js'

const root = out_path(`practice-copy-${random_uuid()}`)
after(() => rm(root, { recursive: true, force: true }))

it('e1: the practice copy holds the same files as the cloud', async () => {
  const cloud = disk(`${root}/cloud`)
  const copy = disk(`${root}/copy`)
  await cloud.put('people/+15555550100/vault/a.md.gz', 'a')
  await cloud.put('people/+15555550100/vault/b.md.gz', 'b')
  await cloud.put('orgs/+sms/data/c.html.gz', 'c')

  const dry = await practice_copy(cloud, copy)
  assert.equal(dry.cloud, 3)
  assert.equal(dry.copies, 3)
  assert.equal(dry.copy, 0)

  const run = await practice_copy(cloud, copy, { write: true })
  assert.equal(run.copied, 3)
  assert.equal(run.copy, run.cloud)
  assert.deepEqual(await copy.walk(''), await cloud.walk(''))
})

it('e1: a second run copies nothing', async () => {
  const cloud = disk(`${root}/again-cloud`)
  const copy = disk(`${root}/again-copy`)
  await cloud.put('orgs/+sms/data/d.html.gz', 'd')
  await practice_copy(cloud, copy, { write: true })
  const again = await practice_copy(cloud, copy, { write: true })
  assert.equal(again.copied, 0)
  assert.equal(again.copy, again.cloud)
})

it('e2: a write to the real files through the practice copy fails', async () => {
  const cloud = disk(`${root}/guard-cloud`)
  await cloud.put('people/+15555550100/vault/e.md.gz', 'e')
  const view = read_only(cloud)
  assert.throws(
    () => view.put('people/+15555550100/vault/e.md.gz', 'x'),
    /read only/
  )
  assert.throws(
    () => view.delete('people/+15555550100/vault/e.md.gz'),
    /read only/
  )
  assert.equal(
    String((await cloud.get('people/+15555550100/vault/e.md.gz')).body),
    'e'
  )
})

it('e2: a run leaves the real files as they were', async () => {
  const cloud = disk(`${root}/same-cloud`)
  const copy = disk(`${root}/same-copy`)
  await cloud.put('people/+15555550100/vault/f.md.gz', 'f')
  await copy.put('people/+15555550100/vault/only-in-copy.md.gz', 'g')
  const before = await cloud.walk('')
  await practice_copy(cloud, copy, { write: true })
  assert.deepEqual(await cloud.walk(''), before)
  assert.equal(
    await copy.get('people/+15555550100/vault/only-in-copy.md.gz'),
    null
  )
})
