/**
 * s1: a person key is a pass that ends in days and covers only named folders.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { sign_pass } from '#root/src/can/pass.js'
import {
  issue_person_key,
  MAX_KEY_DAYS,
  verify_person_key
} from '#root/src/sign-on/node/person-key.js'

const secret = 'person-key-test-secret-at-least-thirty-two-bytes'
const phone = '+14155550123'
const DAY_MS = 86_400_000

it('a key carries its owner, its session, its folders, and an end', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const { key_id, pass, exp } = issue_person_key(
    { phone, days: 7, paths: ['vault', 'Projects'] },
    secret,
    now
  )
  assert.match(key_id, /^k-[a-f0-9]{12}$/)
  assert.equal(exp, Math.floor(now / 1000) + 7 * 86_400)
  assert.deepEqual(verify_person_key(pass, secret, now), {
    phone,
    paths: ['vault', 'Projects'],
    key_id,
    exp
  })
})

it('a key stops at its end, and is listed as ended', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const { pass } = issue_person_key(
    { phone, days: 1, paths: ['vault'] },
    secret,
    now
  )
  assert.equal(
    verify_person_key(pass, secret, now + DAY_MS - 1000).phone,
    phone
  )
  assert.throws(() => verify_person_key(pass, secret, now + DAY_MS + 31_000))
})

it(`a key never lasts past ${MAX_KEY_DAYS} days`, () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const long = sign_pass(
    {
      aud: 'realness-person-key',
      phone,
      paths: ['vault'],
      key_id: 'k-abcdef123456'
    },
    secret,
    { life_s: (MAX_KEY_DAYS + 30) * 86_400, now }
  )
  assert.throws(() => verify_person_key(long, secret, now), /person key/)
})

it('a key is refused when the days or folders are wrong', () => {
  for (const days of [0, -1, 1.5, MAX_KEY_DAYS + 1, '7'])
    assert.throws(() =>
      issue_person_key({ phone, days, paths: ['vault'] }, secret)
    )
  for (const paths of [[], null, ['../etc'], ['/abs'], 'vault'])
    assert.throws(() => issue_person_key({ phone, days: 7, paths }, secret))
})

it('a key is refused when a byte changes, or it names another owner', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const { pass } = issue_person_key(
    { phone, days: 7, paths: ['vault'] },
    secret,
    now
  )
  const [body, signature] = pass.split('.')
  const tampered = `${body}.${signature.slice(0, -2)}aa`
  assert.throws(() => verify_person_key(tampered, secret, now))
  assert.throws(() =>
    verify_person_key(pass, 'another-secret-at-least-thirty-two-bytes', now)
  )
  assert.throws(() =>
    verify_person_key(
      sign_pass({ aud: 'realness-harness', phone, paths: ['vault'] }, secret, {
        life_s: 7 * 86_400,
        now
      }),
      secret,
      now
    )
  )
})
