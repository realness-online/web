import assert from 'node:assert/strict'
import { after, before, it } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { disk } from '#root/src/can/disk.js'
import { dev_issuer } from '#root/src/sync/dev-token.js'
import { rights } from '#root/src/sync/rights.js'
import { sync_service } from '#root/src/sync/server.js'
import { usage_row } from '#root/src/proxy/usage.js'
import { balance_html } from '#root/src/proxy/balance.js'
import {
  reader,
  actors,
  loops,
  usage,
  person,
  limit,
  report,
  costs,
  text
} from '../../src/control/reads.js'
import { redact } from '../../src/control/output.js'
import { out_path } from '#root/lib/output.js'

const dir = out_path(`control-reads-test-${randomUUID()}`)
const issuer = dev_issuer()
const storage = disk(dir)
const admin = '+15555550100'
const owner = '+15555550101'
const loop_id = 'a-0123456789ab'
const now = Date.parse('2026-09-30T12:01:00Z')
let server, url

before(async () => {
  await mkdir(dir, { recursive: true })
  await storage.put('admins.html', `<a href="tel:${admin}">Admin</a>`)
  await storage.put(
    'halos/realness-1/status.html',
    `<article itemscope itemtype="/halo"><meta itemprop="name" content="realness-1"><meta itemprop="checked" content="2026-09-30T12:00:00.000Z"></article>\n<article itemscope itemtype="/actor"><meta itemprop="id" content="${loop_id}"><meta itemprop="owner" content="${owner}"><meta itemprop="state" content="idle"></article>\n<article itemscope itemtype="/actor"><meta itemprop="id" content="a-ffffffffffff"><meta itemprop="owner" content="${admin}"><meta itemprop="state" content="running"></article>\n<article itemscope itemtype="/owner"><meta itemprop="owner" content="${owner}"><meta itemprop="day" content="2026-09-29"><meta itemprop="actor_hours" content="2.5"></article>\n<article itemscope itemtype="/owner"><meta itemprop="owner" content="${owner}"><meta itemprop="day" content="2026-08-31"><meta itemprop="actor_hours" content="9"></article>\n`
  )
  await storage.put(
    `loops/${loop_id}/record.html`,
    `<article itemscope itemtype="/loop"><meta itemprop="id" content="${loop_id}"><meta itemprop="owner" content="${owner}"><meta itemprop="status" content="running"><meta itemprop="runs" content="3"><meta itemprop="tokens" content="900"><meta itemprop="started" content="2026-09-30T11:00:00Z"><p itemprop="goal">tune &lt;poster&gt; &amp; trace</p></article>\n`
  )
  for (const [time, cost] of [
    ['120000000', 0.01],
    ['120100000', 0.02]
  ]) {
    await storage.put(
      `usage/${owner}/2026-09-30/${time}-${loop_id}-abc123.html`,
      usage_row({
        model: 'deepseek',
        actor: loop_id,
        status: 200,
        request_bytes: 10,
        reply_bytes: 20,
        usage: { prompt_tokens: 100, completion_tokens: 50, cost }
      })
    )
  }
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
  await rm(dir, { recursive: true, force: true })
})

const as = phone =>
  reader('local', { url, token: async () => issuer.token(phone) })

it("actor list and show come from the halo's last report", async () => {
  const sync = await as(admin)
  assert.equal((await actors(sync, null, now)).length, 2)
  const [actor] = await actors(sync, loop_id, now)
  assert.equal(actor.halo, 'realness-1')
  assert.equal(actor.age_s, 60)
  await assert.rejects(actors(sync, 'a-000000000000', now), /no actor/)
})

it('loop records parse, unescape, and type their counts', async () => {
  const [loop] = await loops(await as(admin))
  assert.equal(loop.goal, 'tune <poster> & trace')
  assert.equal(loop.runs, 3)
  await assert.rejects(loops(await as(admin), '../x'), /invalid loop id/)
})

it('usage totals one day; an empty day is zero, not an error', async () => {
  const sync = await as(admin)
  const day = await usage(sync, owner, '2026-09-30')
  assert.deepEqual([day.calls, day.tokens], [2, 300])
  assert.ok(Math.abs(day.cost - 0.03) < 1e-9)
  assert.equal((await usage(sync, owner, '2026-01-01')).calls, 0)
  await assert.rejects(usage(sync, owner, 'yesterday'), /YYYY-MM-DD/)
})

it('person gathers only that phone, and output masks it', async () => {
  const found = await person(await as(admin), owner, { day: '2026-09-30', now })
  assert.deepEqual(
    found.actors.map(a => a.id),
    [loop_id]
  )
  assert.equal(found.loops.length, 1)
  assert.equal(found.usage.tokens, 300)
  assert.equal(JSON.stringify(redact(found)).includes(owner), false)
  assert.match(text.person(found), /actors: 1/)
})

it('costs joins this month of actor hours and model cost per person', async () => {
  const found = await costs(await as(admin), { now: new Date(now) })
  assert.equal(found.month, '2026-09')
  const [first] = found.people
  assert.equal(first.phone, owner)
  assert.equal(first.actor_hours, 2.5)
  assert.equal(first.calls, 2)
  assert.ok(Math.abs(first.cost - 0.03) < 1e-9)
  assert.match(text.costs(found), /2\.5 actor hours/)
})

it("non-admins cannot read other people's records", async () => {
  const sync = await as(owner)
  await assert.rejects(actors(sync), /403/)
  await assert.rejects(loops(sync), /403/)
  await assert.rejects(
    usage(await as('+15555550102'), owner, '2026-09-30'),
    /403/
  )
})

it('actor idle writes a request only the halo can read; loop stop writes stop.html', async () => {
  const { request_actor, request_loop_stop } =
    await import('../../src/control/reads.js')
  const { read_request } = await import('#root/src/sync/actor-request.js')
  const sync = await as(admin)
  const done = await request_actor(sync, 'a-ffffffffffff', 'idle', now)
  assert.equal(done.halo, 'realness-1')
  const stored = read_request(
    (
      await storage.get('halos/realness-1/requests/a-ffffffffffff.html')
    ).body.toString()
  )
  assert.equal(stored.action, 'idle')
  assert.equal(stored.id, done.request)
  assert.equal(
    (await request_actor(sync, loop_id, 'idle', now)).already,
    'idle'
  )
  await assert.rejects(
    request_actor(sync, loop_id, 'destroy', now),
    /idle\|stop/
  )
  await assert.rejects(
    request_actor(await as(owner), loop_id, 'stop', now),
    /403/
  )
  await request_loop_stop(sync, loop_id)
  assert.ok(await storage.get(`loops/${loop_id}/stop.html`))
})

it('b1e: limit sums today and the month against free limits', async () => {
  await storage.put(
    `usage/${owner}/2026-09-02/000000000Z-phone-def456.html`,
    usage_row({
      model: 'm',
      actor: 'phone',
      status: 200,
      request_bytes: 1,
      reply_bytes: 1,
      usage: { prompt_tokens: 1000, completion_tokens: 0, cost: 0.2 }
    })
  )
  await storage.put(
    `usage/${owner}/2026-08-31/000000000Z-phone-def456.html`,
    usage_row({
      model: 'm',
      actor: 'phone',
      status: 200,
      request_bytes: 1,
      reply_bytes: 1,
      usage: { prompt_tokens: 9999, completion_tokens: 0, cost: 5 }
    })
  )
  const sync = await as(admin)
  const found = await limit(sync, owner, new Date(now))
  assert.equal(found.plan, 'free')
  assert.equal(found.free.day.used.toFixed(2), '0.03')
  assert.equal(found.free.month.used.toFixed(2), '0.23')
  assert.equal(found.free.day.left.toFixed(2), '0.02')
  assert.equal(found.free.month.limit, 1)
  assert.equal(found.paid, null)
  assert.match(
    text.limit(found),
    /today: \$0\.0300 of \$0\.0500 free use \(60%\), \$0\.0200 left/
  )
  const fresh = await limit(sync, '+15555550109', new Date(now))
  assert.equal(fresh.free.month.used, 0)
  await assert.rejects(limit(sync, 'nope'), /limit <phone>/)
})

it('report sums every person, by day and by model and client', async () => {
  for (const [index, [day, client, latency, status]] of [
    ['2026-09-28', 'pi/1.0', 100, 200],
    ['2026-09-28', 'pi/1.0', 900, 200],
    ['2026-09-29', 'browser', 300, 429]
  ].entries())
    await storage.put(
      `usage/${owner}/${day}/12000000${index}Z-a-abcdef123456-abc123.html`,
      usage_row({
        model: 'm',
        actor: 'a-abcdef123456',
        client,
        provider: 'DeepInfra',
        latency_ms: latency,
        status,
        request_bytes: 1,
        reply_bytes: 1
      })
    )
  const sync = await as(admin)
  const found = await report(sync, { day: '2026-09-29', days: 2 })
  assert.deepEqual([found.from, found.to], ['2026-09-28', '2026-09-29'])
  assert.deepEqual(
    [
      found.totals.calls,
      found.totals.errors,
      found.totals.p95_ms,
      found.totals.cache_hit_rate
    ],
    [3, 1, 900, 0]
  )
  assert.deepEqual(
    [
      found.daily.map(day => day.calls),
      found.by_client.map(group => [group.name, group.errors])
    ],
    [
      [2, 1],
      [
        ['pi/1.0', 0],
        ['browser', 1]
      ]
    ]
  )
  assert.match(
    text.report(found),
    /2026-09-28\.\.2026-09-29, 1 people: 3 calls, 1 errors \(33\.3%\), p50 300ms, p95 900ms/
  )
  await assert.rejects(report(sync, { days: 99 }), /days must be 1 to 31/)
})

it('b5: a balance shows the credit paid calls spent at cost plus margin', async () => {
  await storage.put(
    `usage/${owner}/2026-09-01/000000001Z-phone-paid01.html`,
    usage_row({
      model: 'm',
      actor: 'phone',
      plan: 'paid',
      status: 200,
      request_bytes: 1,
      reply_bytes: 1,
      usage: { prompt_tokens: 10, completion_tokens: 0, cost: 0.02 }
    })
  )
  await storage.put(
    `billing/${owner}/balance.html`,
    balance_html({
      packs: [{ id: 'pi_1', amount: 5, at: '2026-08-31T10:00:00.000Z' }],
      settled: { amount: 0, through: '' }
    })
  )
  const found = await limit(await as(admin), owner, new Date(now))
  assert.equal(found.plan, 'paid')
  assert.equal(found.paid.used.toFixed(3), '0.024')
  assert.match(
    text.limit(found),
    /credit: \$0\.02 of \$5\.00 \(0%\), \$4\.98 left/
  )
  await storage.delete?.(`billing/${owner}/balance.html`)
})
