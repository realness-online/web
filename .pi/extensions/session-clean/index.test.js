import assert from 'node:assert/strict'
import { mkdirSync as mkdir, mkdtempSync, readFileSync, writeFileSync as write } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync as gunzip, gzipSync as gzip } from 'node:zlib'
import session_clean from './index.js'

const SECRET = 'plain-looking-value-1234'

/** A harness root with one secret in an env file, and one session that holds it. */
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'session-clean-'))
  mkdir(join(root, 'apps/realness'), { recursive: true })
  write(join(root, 'apps/realness/.env.local'), `OPENAI_API_KEY=${SECRET}\n`)
  const file = join(root, 'vault/Sessions/one.html.gz')
  mkdir(join(root, 'vault/Sessions'), { recursive: true })
  write(file, gzip(`<p>key ${SECRET}</p>\n`))
  return { root, file }
}

const fake_pi = () => {
  const handlers = {}
  return { handlers, on: (name, fn) => (handlers[name] = fn) }
}

const context = file => ({ sessionManager: { getSessionFile: () => file } })

test('a turn that wrote a secret leaves it cleaned, and one copy', async () => {
  const { root, file } = fixture()
  const pi = fake_pi()
  session_clean(pi, { root })
  await pi.handlers.session_start(undefined, context(file))
  await pi.handlers.turn_end(undefined, context(file))
  assert.equal(gunzip(readFileSync(file)).toString('utf8'), '<p>key [secret]</p>\n')
})

test('a turn that wrote nothing new does not touch the file', async () => {
  const { root, file } = fixture()
  const pi = fake_pi()
  session_clean(pi, { root })
  await pi.handlers.session_start(undefined, context(file))
  await pi.handlers.turn_end(undefined, context(file))
  const bytes = readFileSync(file)
  await pi.handlers.turn_end(undefined, context(file))
  assert.deepEqual(readFileSync(file), bytes)
})

test('an appended secret is cleaned on the next turn', async () => {
  const { root, file } = fixture()
  const pi = fake_pi()
  session_clean(pi, { root })
  await pi.handlers.session_start(undefined, context(file))
  await pi.handlers.turn_end(undefined, context(file))
  write(file, Buffer.concat([readFileSync(file), gzip(`<p>${SECRET}</p>\n`)]))
  await pi.handlers.session_shutdown(undefined, context(file))
  assert.equal(gunzip(readFileSync(file)).toString('utf8'), '<p>key [secret]</p>\n<p>[secret]</p>\n')
})

test('the clean runs in its own process, not in pi', async () => {
  const { root, file } = fixture()
  const { clean_in_child } = await import('./index.js')
  const { EventEmitter } = await import('node:events')
  let launched
  const start = (command, args) => {
    launched = { command, args }
    const child = new EventEmitter()
    setTimeout(() => child.emit('exit', 0), 0)
    return child
  }
  assert.equal(await clean_in_child(file, root, start), 0)
  assert.equal(launched.command, process.execPath)
  assert.deepEqual(launched.args.slice(1), [file, root])
  assert.match(launched.args[0], /session-clean\/clean\.js$/)
})

test('an open session keeps its read image whole until it closes (s7)', async () => {
  const require = createRequire(join(import.meta.dirname, '../../../apps/realness/package.json'))
  const sharp = require('sharp')
  const png = (
    await sharp({ create: { width: 600, height: 20, channels: 3, background: '#336699' } })
      .png()
      .toBuffer()
  ).toString('base64')
  const { root, file } = fixture()
  const row = `<article><span itemprop="role">toolResult</span><span itemprop="toolName">read</span><ol itemprop="content"><li><div itemscope><span itemprop="type">text</span><pre itemprop="text">Read image file [image/png]</pre></div></li><li><div itemscope><span itemprop="type">image</span><span itemprop="data">${png}</span><span itemprop="mimeType">image/png</span></div></li></ol></article>\n`
  write(file, gzip(row))
  const pi = fake_pi()
  session_clean(pi, { root })
  await pi.handlers.session_start(undefined, context(file))
  await pi.handlers.turn_end(undefined, context(file))
  const small = gunzip(readFileSync(file)).toString('utf8')
  assert.match(small, /itemprop="mimeType">image\/png</)
  assert.match(small, /itemprop="text">Read image file/)
  await pi.handlers.turn_end(undefined, context(file))
  assert.equal(gunzip(readFileSync(file)).toString('utf8'), small)
})
