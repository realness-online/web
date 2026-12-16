#!/usr/bin/env node
/**
 * t1: a closed session drops its thinking signatures, so a stamp only an open
 * conversation needs leaves the file. Every other byte stays, and the rewrite
 * leaves no backup copy.
 *
 *   node .pi/bin/sessions/signatures.js <session page>...
 */
import { readFileSync as read, renameSync as rename, writeFileSync as write } from 'node:fs'
import { randomUUID as random_uuid } from 'node:crypto'
import { join } from 'node:path'
import { gunzipSync as gunzip, gzipSync as gzip } from 'node:zlib'

const runtime = name =>
  import(join(import.meta.dirname, `../../runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/${name}.js`))

const SIGNATURE = /<span itemprop="thinkingSignature">[^<]*<\/span>/g

/**
 * Drop every thinking signature from a session page's text.
 * @param {string} text
 * @returns {string}
 */
export const drop_text = text => text.replace(SIGNATURE, '')

/**
 * Drop signatures from one closed session file in place, atomically.
 * @param {string} path
 * @returns {Promise<'dropped' | 'unchanged'>}
 */
export const drop_file = async path => {
  const { assert_session_closed } = await runtime('session-compaction')
  const { sessionHtmlToEntries } = await runtime('session-html')
  assert_session_closed(path)
  const text = gunzip(read(path)).toString('utf8')
  const small = drop_text(text)
  if (small === text) return 'unchanged'
  if (sessionHtmlToEntries(small).length !== sessionHtmlToEntries(text).length)
    throw new Error(`Session changed shape: ${path}`)
  const temporary = `${path}.shrinking-${random_uuid()}`
  write(temporary, gzip(small), { flag: 'wx', mode: 0o600 })
  rename(temporary, path)
  return 'dropped'
}

const run = async () => {
  for (const path of process.argv.slice(2)) console.log(`${await drop_file(path)} ${path}`)
}

if (process.argv[1] === import.meta.filename) await run()
