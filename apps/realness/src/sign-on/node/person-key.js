import { randomBytes as random_bytes } from 'node:crypto'
import { check_secret, open_pass, sign_pass } from '#root/src/can/pass.js'
import { limit_path } from '#root/src/files/paths.js'
import {
  HOURS_PER_DAY,
  MS_PER_SECOND,
  SECONDS_PER_HOUR
} from '#root/lib/units.js'

const SECONDS_PER_DAY = HOURS_PER_DAY * SECONDS_PER_HOUR

/**
 * s1: a person key is a pass a program keeps instead of the person's own
 * sign-in. It ends in days and reaches only the folders it names.
 */
const AUDIENCE = 'realness-person-key'
const NAME = 'person key'
const MAX_PATHS = 100
const KEY_BYTES = 6
const PHONE = /^\+[1-9]\d{6,14}$/
const KEY = /^k-[a-f0-9]{12}$/

/** The longest a person key may live, in days. */
export const MAX_KEY_DAYS = 90

/**
 * @typedef {{ phone: string, paths: string[], key_id: string, exp: number }} PersonKey
 */

/**
 * Mint a key for an owner and session, reaching `paths` for `days` days.
 * @param {{ phone: string, days: number, paths: string[] }} claims
 * @param {string} secret
 * @param {number} [now]
 * @returns {{ key_id: string, pass: string, exp: number }}
 */
export const issue_person_key = (
  { phone, days, paths },
  secret,
  now = Date.now()
) => {
  check_secret(secret, NAME)
  if (!PHONE.test(phone)) throw new Error('a person key needs a verified owner')
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_KEY_DAYS)
    throw new Error(`a person key ends within ${MAX_KEY_DAYS} days`)
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    paths.length > MAX_PATHS ||
    !paths.every(limit_path)
  )
    throw new Error('a person key names the folders it reaches')
  const key_id = `k-${random_bytes(KEY_BYTES).toString('hex')}`
  const life_s = days * SECONDS_PER_DAY
  const pass = sign_pass(
    { aud: AUDIENCE, phone, paths: [...paths], key_id },
    secret,
    { life_s, now }
  )
  return {
    key_id,
    pass,
    exp: Math.floor(now / MS_PER_SECOND) + life_s
  }
}

/**
 * @param {string} pass
 * @param {string} secret
 * @param {number} [now]
 * @returns {PersonKey}
 */
export const verify_person_key = (pass, secret, now = Date.now()) => {
  check_secret(secret, NAME)
  const claims = open_pass(pass, secret, {
    audience: AUDIENCE,
    life_s: MAX_KEY_DAYS * SECONDS_PER_DAY,
    name: NAME,
    now
  })
  const { phone, paths, key_id, exp } = claims
  if (!PHONE.test(phone)) throw new Error(`bad ${NAME}`)
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    paths.length > MAX_PATHS ||
    !paths.every(limit_path)
  )
    throw new Error(`bad ${NAME}`)
  if (typeof key_id !== 'string' || !KEY.test(key_id))
    throw new Error(`bad ${NAME}`)
  return { phone, paths, key_id, exp }
}
