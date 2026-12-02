import assert from 'node:assert/strict'
import { it } from 'node:test'
import { item_html, read_items } from '#root/lib/items.js'
import { run_link } from '#root/src/command/link-command.js'

let count = 0
const job = name => ({
  id: `job-${++count}`,
  kind: 'scout',
  name,
  status: 'waiting',
  asked: `2026-11-30T10:0${count}:00.000Z`
})

/** A jobs page the link writes back to, and the test adds jobs to. */
const fake_store = () => {
  let jobs = [job('first')]
  let writes = 0
  return {
    add: name => jobs.push(job(name)),
    version: async () => String(writes),
    cat: async () =>
      Buffer.from(jobs.map(one => item_html('job', one)).join('')),
    put: async (path, bytes) => {
      writes++
      jobs = read_items(bytes.toString('utf8'), 'job')
    }
  }
}

it('every job signs its own pass, so a stale one never fails a run', async () => {
  const store = fake_store()
  const signed = []
  const ran = []
  const stop = new AbortController()
  const link = run_link([], {
    stdout: { write: () => true },
    store,
    up: async () => true,
    every: 15,
    sign: async phone => {
      signed.push(phone)
      return `pass-${signed.length}`
    },
    run: async one => {
      ran.push(one.name)
      store.add(`later-${ran.length}`)
      return { code: 0, said: 'done' }
    },
    signal: stop.signal
  })
  await new Promise(done => setTimeout(done, 120))
  stop.abort()
  await link
  assert.ok(ran.length >= 2, `ran ${ran.join(' ')}`)
  assert.equal(signed.length, ran.length, 'one sign per job')
  assert.deepEqual(new Set(signed), new Set(['+16282281824']))
})
