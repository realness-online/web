#!/usr/bin/env node
/**
 * s6: replay small sessions beside their whole copies. Every small session
 * opens through the installed reader; its context and `remember` turns match
 * the whole one once image data and signatures are set aside.
 *
 *   node .pi/bin/sessions/replay.js <whole-dir> <small-dir>
 */
import { readdirSync as list, existsSync as exists } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'

const runtime = name =>
  import(join(import.meta.dirname, `../../runtime/node_modules/@earendil-works/pi-coding-agent/dist/core/${name}.js`))

process.env.PI_SESSION_READER ??= join(import.meta.dirname, '../../runtime/node_modules/.bin/pi-session-read')
const { readSession } = await import('../../extensions/memory/index-db.js')

/**
 * Drop what a small session is allowed to change: image data and signatures.
 * @param {unknown} value
 */
const shape = value => {
  if (Array.isArray(value)) return value.map(shape)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === 'thinkingSignature') continue
    if (key === 'data' && value.type === 'image') {
      out[key] = '<image>'
      continue
    }
    if (key === 'mimeType' && value.type === 'image') {
      out[key] = '<image>'
      continue
    }
    out[key] = shape(item)
  }
  return out
}

const turns_of = async file => (await readSession(file)).map(({ session_file, ...turn }) => turn)

/**
 * Compare every session in a small folder with its whole copy.
 * @param {string} whole
 * @param {string} small
 */
export const replay = async (whole, small) => {
  const { read_html_session } = await runtime('session-storage')
  const names = list(small).filter(name => name.endsWith('.html.gz') && !name.includes('.turns.'))
  const report = { sessions: names.length, context: 0, remember: 0, failed: [] }
  for (const name of names) {
    const one = join(whole, name)
    const other = join(small, name)
    if (!exists(one)) {
      report.failed.push(`${name}: no whole copy`)
      continue
    }
    try {
      const same_context = equal(shape(read_html_session(one)), shape(read_html_session(other)))
      const same_remember = equal(await turns_of(one), await turns_of(other))
      if (same_context) report.context += 1
      else report.failed.push(`${name}: context differs`)
      if (same_remember) report.remember += 1
      else report.failed.push(`${name}: remember differs`)
    } catch (error) {
      report.failed.push(`${name}: ${error.message.split('\n')[0]}`)
    }
  }
  return report
}

const run = async () => {
  const [whole, small] = process.argv.slice(2)
  if (!whole || !small) throw new Error('Usage: replay.js <whole-dir> <small-dir>')
  const report = await replay(whole, small)
  console.log(
    `${report.sessions} sessions: ${report.context} context match, ${report.remember} remember match, ${report.failed.length} failed`
  )
  for (const line of report.failed) console.log(`failed: ${line}`)
  if (report.failed.length) process.exit(1)
}

if (process.argv[1] === import.meta.filename) await run()
