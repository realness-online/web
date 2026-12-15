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
  plan_graph,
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

it('closing a graph waits for its pending revision write', async () => {
  const puts = []
  const storage = {
    async put(key) {
      puts.push(key)
    },
    async delete() {}
  }
  const graph = plan_graph({
    storage,
    rights: { grants: async () => ({ grants: [] }) }
  })
  await storage.put('people/+14155550123/vault/Projects/a.md', 'a')
  await storage.put('people/+14155550123/vault/Projects/b.md', 'b')
  await graph.close()
  assert.equal(puts.filter(key => key === PLAN_GRAPH_REV).length, 2)
})
