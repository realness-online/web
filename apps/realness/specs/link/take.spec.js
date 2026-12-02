import assert from 'node:assert/strict'
import { it } from 'node:test'
import { item_html } from '#root/lib/items.js'
import { read_jobs, waiting_jobs } from '#root/src/link/jobs.js'
import { take_jobs } from '#root/src/link/take.js'

const job = (id, status = 'waiting') => ({
  id,
  kind: 'scout',
  name: `scout-${id}`,
  status,
  asked: `2026-11-30T10:0${id}:00.000Z`
})

const page = jobs => jobs.map(one => item_html('job', one)).join('')

/** A store whose page moves only when it is written. */
const fake_store = jobs => {
  let html = page(jobs)
  let writes = 0
  return {
    writes: () => writes,
    version: async () => String(writes),
    cat: async () => Buffer.from(html),
    put: async (path, bytes) => {
      writes++
      html = bytes.toString('utf8')
    },
    jobs: () => read_jobs(html)
  }
}

it('a job is marked running, then how it ended', async () => {
  const store = fake_store([job('1')])
  await take_jobs({
    store,
    run: async () => ({ code: 0, said: 'found three leads' }),
    now: () => '2026-11-30T11:00:00.000Z'
  })(waiting_jobs(page([job('1')])))
  const [after] = store.jobs()
  assert.equal(after.status, 'done')
  assert.equal(after.said, 'found three leads')
  assert.equal(after.started, '2026-11-30T11:00:00.000Z')
  assert.equal(after.ended, '2026-11-30T11:00:00.000Z')
})

it('a failed run says failed and keeps its last line', async () => {
  const store = fake_store([job('1')])
  await take_jobs({
    store,
    run: async () => ({ code: 2, said: 'no model pass' })
  })([job('1')])
  assert.equal(store.jobs()[0].status, 'failed')
  assert.equal(store.jobs()[0].said, 'no model pass')
})

it('a running job is not taken twice', async () => {
  const store = fake_store([job('1', 'running')])
  let ran = 0
  await take_jobs({ store, run: async () => (ran++, { code: 0, said: '' }) })([
    job('1')
  ])
  assert.equal(ran, 0)
})

it('a page that moved in between leaves the job waiting', async () => {
  const store = fake_store([job('1')])
  store.version = async () => 'stale'
  store.put = async () => {
    const error = new Error('precondition failed')
    error.status = 412
    throw error
  }
  let ran = 0
  await take_jobs({ store, run: async () => (ran++, { code: 0, said: '' }) })([
    job('1')
  ])
  assert.equal(ran, 0)
})
