import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { it } from 'node:test'
import { out_path } from '#root/src/settings/output.js'

const program = new URL(
  '../../server/halo/guest/realness-chat.js',
  import.meta.url
).pathname

/** A stand-in chat bridge that records each request and answers with `reply`. */
const bridge = async reply => {
  mkdirSync(out_path('tests'), { recursive: true })
  const dir = mkdtempSync(join(out_path('tests'), 'guest-chat-'))
  const path = join(dir, 'pi.sock')
  const seen = []
  const server = createServer(socket => {
    socket.setEncoding('utf8')
    socket.once('data', line => {
      seen.push(JSON.parse(line))
      socket.end(reply.map(value => JSON.stringify(value) + '\n').join(''))
    })
  })
  await new Promise(done => server.listen(path, done))
  return {
    path,
    seen,
    close: () => (server.close(), rmSync(dir, { recursive: true, force: true }))
  }
}

const run = (path, line) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [program, path])
    let out = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.on('error', reject)
    child.on('close', () =>
      resolve(
        out
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(text => JSON.parse(text))
      )
    )
    child.stdin.end(line + '\n')
  })

it('a message gets its reply while the socket stays open', async () => {
  const pi = await bridge([{ type: 'delta', text: 'Hi' }, { type: 'done' }])
  try {
    const replies = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [program, pi.path])
      let out = ''
      const fail = setTimeout(() => {
        child.kill()
        reject(new Error('guest waited for stdin to close'))
      }, 2000)
      child.stdout.on('data', chunk => (out += chunk))
      child.on('error', reject)
      child.on('close', () => {
        clearTimeout(fail)
        resolve(
          out
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(text => JSON.parse(text))
        )
      })
      child.stdin.write(JSON.stringify({ message: 'hello' }) + '\n')
    })
    assert.deepEqual(replies, [{ type: 'delta', text: 'Hi' }, { type: 'done' }])
  } finally {
    pi.close()
  }
})

it('a chat command reaches the bridge and its reply comes back', async () => {
  const pi = await bridge([
    { type: 'done', text: 'Thinking: high', level: 'high' }
  ])
  try {
    assert.deepEqual(
      await run(pi.path, JSON.stringify({ command: 'thinking', args: 'high' })),
      [{ type: 'done', text: 'Thinking: high', level: 'high' }]
    )
    assert.deepEqual(await run(pi.path, JSON.stringify({ command: 'stop' })), [
      { type: 'done', text: 'Thinking: high', level: 'high' }
    ])
    assert.deepEqual(pi.seen, [
      { command: 'thinking', args: 'high' },
      { command: 'stop', args: '' }
    ])
  } finally {
    pi.close()
  }
})

it('messages still relay, and bad lines never reach the bridge', async () => {
  const pi = await bridge([{ type: 'delta', text: 'Hi' }, { type: 'done' }])
  try {
    assert.deepEqual(await run(pi.path, JSON.stringify({ message: 'hello' })), [
      { type: 'delta', text: 'Hi' },
      { type: 'done' }
    ])
    assert.deepEqual(await run(pi.path, JSON.stringify({ command: 4 })), [
      { type: 'error', text: 'invalid command' }
    ])
    assert.deepEqual(
      await run(pi.path, JSON.stringify({ command: 'stop', args: 4 })),
      [{ type: 'error', text: 'invalid command' }]
    )
    assert.deepEqual(await run(pi.path, JSON.stringify({ message: ' ' })), [
      { type: 'error', text: 'invalid message' }
    ])
    assert.deepEqual(await run(pi.path, 'nope'), [
      { type: 'error', text: 'invalid message' }
    ])
    assert.deepEqual(pi.seen, [{ message: 'hello' }])
    await run(
      pi.path,
      JSON.stringify({ message: 'archive it', load: 'vault/Projects/foo' })
    )
    assert.deepEqual(pi.seen.at(-1), {
      message: 'archive it',
      load: 'vault/Projects/foo'
    })
    assert.deepEqual(
      await run(pi.path, JSON.stringify({ message: 'archive it', load: 4 })),
      [{ type: 'error', text: 'invalid load' }]
    )
  } finally {
    pi.close()
  }
})

it('the terminal starts at the harness root, where Pi finds its extensions', () => {
  const pty = readFileSync(
    new URL('../../server/halo/guest/realness-pty.js', import.meta.url),
    'utf8'
  )
  assert.match(pty, /^const HARNESS_DIR = '\/realness'$/m)
  assert.match(pty, /cwd: HARNESS_DIR/)
})
