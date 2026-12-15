/**
 * r8: a burst of plan writes shares one revision write, at most one per
 * second, and a refused revision write leaves the plan write standing.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import {
  PLAN_GRAPH_REV,
  REV_GAP_MS,
  bump_revision,
  revision_written
} from '#root/src/sync/plan-graph.js'

const counting = ({ refuse = 0 } = {}) => {
  const times = []
  let refusals = refuse
  return {
    times,
    async put(key) {
      assert.equal(key, PLAN_GRAPH_REV)
      times.push(Date.now())
      if (refusals > 0) {
        refusals--
        throw new Error('gcs put server/plan-graph-rev.gz: 429')
      }
    }
  }
}

it('ten fast bumps write the revision twice, a second apart', async () => {
  const storage = counting()
  for (let i = 0; i < 10; i++) bump_revision(storage)
  await revision_written(storage)
  assert.equal(storage.times.length, 1)
  for (let i = 0; i < 10; i++) bump_revision(storage)
  await revision_written(storage)
  assert.equal(storage.times.length, 2)
  assert.ok(storage.times[1] - storage.times[0] >= REV_GAP_MS - 5)
})

it('a refused revision write retries until it lands', async () => {
  const storage = counting({ refuse: 1 })
  const logged = []
  bump_revision(storage, message => logged.push(message))
  await revision_written(storage)
  assert.equal(storage.times.length, 2)
  assert.equal(logged.length, 1)
  assert.match(logged[0], /429/)
})
