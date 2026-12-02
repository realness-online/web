import assert from 'node:assert/strict'
import { it } from 'node:test'
import { item_html } from '#root/lib/items.js'
import { make_link } from '#root/src/link/link.js'

const page = jobs => jobs.map(job => item_html('job', job)).join('')

const job = (id, status, asked) => ({
  id,
  kind: 'scout',
  name: `scout-${id}`,
  status,
  asked
})

it('a halo that is down is left alone: no read, nothing taken', async () => {
  let reads = 0
  const link = make_link({
    halo_up: async () => false,
    read_page: async () => {
      reads++
      return page([job('a', 'waiting', '2026-11-30T10:00:00.000Z')])
    },
    take: async () => assert.fail('took a job with the halo down')
  })
  assert.equal(await link.tick(), 'halo down')
  assert.equal(reads, 0)
})

it('a halo that is up gets the waiting jobs, oldest first', async () => {
  const taken = []
  const link = make_link({
    halo_up: async () => true,
    read_page: async () =>
      page([
        job('b', 'waiting', '2026-11-30T10:05:00.000Z'),
        job('c', 'running', '2026-11-30T09:00:00.000Z'),
        job('a', 'waiting', '2026-11-30T10:00:00.000Z')
      ]),
    take: async jobs => taken.push(...jobs.map(one => one.id))
  })
  assert.equal(await link.tick(), '2 waiting')
  assert.deepEqual(taken, ['a', 'b'])
})

it('no jobs page means nothing to take', async () => {
  const link = make_link({
    halo_up: async () => true,
    read_page: async () => null,
    take: async () => assert.fail('took from a missing page')
  })
  assert.equal(await link.tick(), '0 waiting')
})

it('stop ends the minute checks', async () => {
  let ticks = 0
  const link = make_link({
    halo_up: async () => {
      ticks++
      return false
    },
    read_page: async () => null,
    take: async () => {},
    every: 5
  })
  link.start(() => {})
  await new Promise(done => setTimeout(done, 30))
  link.stop()
  const seen = ticks
  await new Promise(done => setTimeout(done, 30))
  assert.ok(seen >= 2)
  assert.equal(ticks, seen)
})
