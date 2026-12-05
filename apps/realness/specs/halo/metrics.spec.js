import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  metrics_from,
  metric_fields,
  owner_days,
  percentile,
  summarize
} from '../../src/halo/metrics.js'

it('nearest-rank percentiles are real samples, not interpolations', () => {
  assert.equal(percentile([], 0.5), null)
  assert.equal(percentile([7], 0.5), 7)
  assert.equal(percentile([7], 0.99), 7)
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2)
  assert.equal(percentile([1, 2, 3, 4], 0.99), 4)
  assert.equal(percentile([1, 2, 3, 100], 0.5), 2)
  assert.equal(percentile([1, 2, 3, 100], 0.99), 100)
})

it('summarize ignores non-numbers and reports the count', () => {
  assert.equal(summarize([undefined, null, '12']), null)
  assert.deepEqual(summarize([10, 20, 30]), { count: 3, p50: 20, p99: 30 })
})

const read = rows => () => rows

it('create and reload phases are summarized separately', () => {
  const events = [
    { event: 'create', vm_ms: 100, agent_ms: 10, init_ms: 20, ms: 130 },
    { event: 'create', vm_ms: 200, agent_ms: 20, init_ms: 30, ms: 250 },
    {
      event: 'reload',
      from_memory: true,
      vm_ms: 50,
      agent_ms: 5,
      init_ms: 10,
      ms: 65
    },
    { event: 'exec', ms: 4 }
  ]
  const metrics = metrics_from(['a1'], read(events))
  assert.deepEqual(metrics.create.ms, { count: 2, p50: 130, p99: 250 })
  assert.deepEqual(metrics.create.vm_ms, { count: 2, p50: 100, p99: 200 })
  assert.deepEqual(metrics.reload.ms, { count: 1, p50: 65, p99: 65 })
  assert.equal(metrics.create.agent_ms.p50, 10)
})

it('an event with no timing is left out rather than reported as zero', () => {
  const metrics = metrics_from(
    ['a1'],
    read([
      { event: 'create', hostname: 'h' },
      { event: 'reload', ms: 65 }
    ])
  )
  assert.equal(metrics.create, undefined)
  assert.deepEqual(metrics.reload.ms, { count: 1, p50: 65, p99: 65 })
})

it('no traces means no metrics, not an empty summary', () => {
  assert.deepEqual(metrics_from(['a1'], read([])), {})
})

it('metric fields flatten for the HTML Lines record', () => {
  const fields = metric_fields({
    create: { ms: { count: 2, p50: 130, p99: 250 } },
    probe: { count: 2, p50: 11, p99: 12 }
  })
  assert.deepEqual(fields, {
    create_ms_count: 2,
    create_ms_p50: 130,
    create_ms_p99: 250,
    probe_count: 2,
    probe_p50: 11,
    probe_p99: 12
  })
})

it('the first turn is summarized on its own, apart from create', () => {
  const events = [
    { event: 'create', vm_ms: 100, agent_ms: 10, ms: 130 },
    { event: 'first-turn', ms: 4000 },
    { event: 'first-turn', ms: 9000 }
  ]
  const metrics = metrics_from(['a1'], read(events))
  assert.deepEqual(metrics.turn, { count: 2, p50: 4000, p99: 9000 })
  assert.deepEqual(metrics.create.vm_ms, { count: 1, p50: 100, p99: 100 })
  assert.deepEqual(metric_fields(metrics).turn_p50, 4000)
})

it('owner_days sums running time per owner per day inside the window', () => {
  const h = hour => new Date(Date.UTC(2026, 0, 1, hour)).toISOString()
  const traces = {
    a: [
      { ts: h(1), event: 'create' },
      { ts: h(3), event: 'idle' },
      { ts: h(5), event: 'reload' }
    ],
    b: [
      { ts: h(0), event: 'create' },
      { ts: h(2), event: 'destroy' }
    ]
  }
  const rows = owner_days(
    [{ id: 'a', owner: '+1' }, { id: 'b', owner: '+1' }, { id: 'c' }],
    id => traces[id] ?? [],
    { from: Date.parse(h(1)), to: Date.parse(h(6)) }
  )
  assert.deepEqual(rows, [{ owner: '+1', day: '2026-01-01', actor_hours: 4 }])
})

it('owner_days splits a run at UTC midnight', () => {
  const at = (day, hour) => new Date(Date.UTC(2026, 0, day, hour)).toISOString()
  const rows = owner_days(
    [{ id: 'a', owner: '+1' }],
    () => [
      { ts: at(1, 22), event: 'create' },
      { ts: at(2, 3), event: 'idle' }
    ],
    { from: 0, to: Date.parse(at(3, 0)) }
  )
  assert.deepEqual(rows, [
    { owner: '+1', day: '2026-01-01', actor_hours: 2 },
    { owner: '+1', day: '2026-01-02', actor_hours: 3 }
  ])
})
