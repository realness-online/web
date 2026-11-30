import assert from 'node:assert/strict'
import { it } from 'node:test'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { disk } from '#root/src/can/disk.js'
import { out_path } from '#root/lib/output.js'
import {
  add_pack,
  balance_html,
  balance_left,
  balance_store,
  charge,
  empty_balance,
  read_balance,
  settle
} from '#root/src/proxy/balance.js'

const five = { id: 'pi_1', amount: 5, at: '2026-11-01T10:00:00Z' }
const twenty = { id: 'pi_2', amount: 20, at: '2026-11-10T10:00:00Z' }

it('b1: two packs, a settle, and later use give the right balance', () => {
  let balance = add_pack(add_pack(empty_balance(), five), twenty)
  balance = settle(balance, charge(2.5), '2026-11-20')
  assert.equal(balance.settled.amount, 3)
  assert.equal(balance_left(balance, charge(1)).toFixed(2), '20.80')
})

it('b1: a pack paid twice adds once', () => {
  const balance = add_pack(add_pack(empty_balance(), five), { ...five })
  assert.equal(balance_left(balance, 0), 5)
})

it('b1: the balance page reads back as it was written', () => {
  const balance = settle(
    add_pack(add_pack(empty_balance(), five), twenty),
    3,
    '2026-11-20'
  )
  assert.deepEqual(read_balance(balance_html(balance)), balance)
  assert.deepEqual(read_balance(''), empty_balance())
})

it('b1: a settle from a stale copy keeps a pack another server just added', async () => {
  const root = `${out_path('balance-specs')}/${randomUUID()}`
  const storage = disk(root)
  const a = balance_store(storage)
  const b = balance_store(storage)
  await a.update('+14155550123', stored => add_pack(stored, five))
  await b.get('+14155550123')
  await a.update('+14155550123', stored => add_pack(stored, twenty))
  await b.update('+14155550123', stored => settle(stored, 1, '2026-11-05'))
  const kept = await balance_store(storage, { ttl_ms: 0 }).get('+14155550123')
  assert.deepEqual(
    kept.packs.map(pack => pack.id),
    ['pi_1', 'pi_2']
  )
  await rm(root, { recursive: true, force: true })
})
