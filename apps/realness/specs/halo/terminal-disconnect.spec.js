import assert from 'node:assert/strict'
import { createHmac as create_hmac } from 'node:crypto'
import { connect, createServer as create_server } from 'node:net'
import { it } from 'node:test'
import { make_server, terminal_streams } from '../../src/halo/pty.js'
import { Lines } from '../../src/halo/vsock.js'

const secret = 'terminal-disconnect-secret-at-least-thirty-two-bytes'
process.env.HALO_PASS_SECRET = secret
const phone = '+14155550123'
const body = Buffer.from(
  JSON.stringify({
    aud: 'realness-halo',
    phone,
    exp: Math.floor(Date.now() / 1000) + 240
  })
).toString('base64url')
const pass = `${body}.${create_hmac('sha256', secret).update(body).digest('base64url')}`
const listen = server =>
  new Promise(done => server.listen(0, '127.0.0.1', done))
const close = server => new Promise(done => server.close(done))
const wait_for = async predicate => {
  for (let i = 0; i < 100 && !predicate(); i++)
    await new Promise(done => setTimeout(done, 5))
  assert.ok(predicate(), 'disconnect completed')
}

// sp1: closing the tab leaves every shell running; the sweep idles the actor
// later. A disconnect only releases the hold, once, and never stops it.
it('a passive terminal attach holds nothing; typing holds it until disconnect', async t => {
  const sockets = new Set()
  const guest = create_server(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => socket.write('OK 53\n'))
  })
  await listen(guest)
  const stops = []
  let work = 0
  const server = make_server({
    get: () => ({
      owner: phone,
      vsock_path: { port: guest.address().port, host: '127.0.0.1' }
    }),
    ensure_running: async () => {},
    begin_work: () => {
      work++
    },
    end_work: () => {
      work--
    },
    idle: async (id, tier) => {
      stops.push({ id, tier })
    }
  })
  await listen(server)
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([close(server), close(guest)])
  })
  const attach = async () => {
    const socket = connect(server.address().port, '127.0.0.1')
    sockets.add(socket)
    const lines = new Lines(socket)
    await new Promise(done => socket.once('connect', done))
    socket.write(`${JSON.stringify({ actor: 'a-one', pass })}\n`)
    assert.deepEqual(JSON.parse(await lines.read(1)), { ok: true })
    return socket
  }
  const first = await attach()
  assert.equal(work, 0, 'an attached terminal holds nothing')
  first.write('ls\n')
  await wait_for(() => work === 1)
  const second = await attach()
  assert.equal(work, 1, 'typing in one terminal holds the actor')
  first.destroy()
  await wait_for(() => work === 0)
  assert.equal(stops.length, 0, 'another terminal keeps the actor running')
  second.destroy()
  for (let i = 0; i < 20; i++) {
    const socket = await attach()
    assert.equal(work, 0, 'an attached terminal holds nothing')
    socket.destroy()
  }
  await new Promise(done => setTimeout(done, 20))
  assert.equal(work, 0, 'nothing released twice')
  assert.deepEqual(stops, [], 'a disconnect never stops the actor')
})

it('a quiet terminal stops holding the halo; typing holds it again', async t => {
  const sockets = new Set()
  const guest = create_server(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => socket.write('OK 53\n'))
  })
  await listen(guest)
  let work = 0
  const server = make_server(
    {
      get: () => ({
        owner: phone,
        vsock_path: { port: guest.address().port, host: '127.0.0.1' }
      }),
      ensure_running: async () => {},
      begin_work: () => {
        work++
      },
      end_work: () => {
        work--
      },
      idle: async () => {}
    },
    { quiet_ms: 40 }
  )
  await listen(server)
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([close(server), close(guest)])
  })
  const socket = connect(server.address().port, '127.0.0.1')
  sockets.add(socket)
  const lines = new Lines(socket)
  await new Promise(done => socket.once('connect', done))
  socket.write(`${JSON.stringify({ actor: 'a-one', pass })}\n`)
  assert.deepEqual(JSON.parse(await lines.read(1)), { ok: true })
  assert.equal(work, 0, 'an attached terminal holds nothing')
  socket.write('ls\n')
  await wait_for(() => work === 1)
  await wait_for(() => work === 0)
  assert.equal(socket.destroyed, false, 'the terminal stays open while quiet')
  socket.destroy()
  await new Promise(done => setTimeout(done, 20))
  assert.equal(work, 0, 'closing a quiet terminal releases nothing twice')
})

/** Attach once to a halo whose actor fails to start Pi, in the given VM state. */
const attach_after_pi_failure = async (t, state) => {
  const guest = create_server(socket => {
    socket.on('error', () => {})
    socket.once('data', () => socket.write('OK 53\n'))
  })
  await listen(guest)
  const server = make_server({
    get: () => ({
      owner: phone,
      state,
      vsock_path: { port: guest.address().port, host: '127.0.0.1' }
    }),
    ensure_running: async () => {
      throw new Error('Pi did not start: timed out after 60s')
    },
    begin_work: () => {},
    end_work: () => {},
    idle: async () => {}
  })
  await listen(server)
  const socket = connect(server.address().port, '127.0.0.1')
  t.after(async () => {
    socket.destroy()
    guest.closeAllConnections?.()
    await Promise.all([close(server), close(guest)])
  })
  const lines = new Lines(socket)
  await new Promise(done => socket.once('connect', done))
  socket.write(`${JSON.stringify({ actor: 'a-one', pass })}\n`)
  return JSON.parse(await lines.read(1))
}

it('a running actor whose Pi did not start still opens its terminal, at the shell', async t => {
  assert.deepEqual(await attach_after_pi_failure(t, 'running'), { ok: true })
})

it('an actor that never came up still refuses its terminal with the reason', async t => {
  assert.deepEqual(await attach_after_pi_failure(t, 'stopped'), {
    error: 'Pi did not start: timed out after 60s'
  })
})

it('a sleep notice reaches every attached terminal', async t => {
  const sockets = new Set()
  const guest = create_server(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => socket.write('OK 53\n'))
  })
  await listen(guest)
  const streams = terminal_streams()
  const server = make_server(
    {
      get: () => ({
        owner: phone,
        vsock_path: { port: guest.address().port, host: '127.0.0.1' }
      }),
      ensure_running: async () => {},
      begin_work: () => {},
      end_work: () => {},
      idle: async () => {}
    },
    { streams }
  )
  await listen(server)
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([close(server), close(guest)])
  })
  const socket = connect(server.address().port, '127.0.0.1')
  const lines = new Lines(socket)
  await new Promise(done => socket.once('connect', done))
  socket.write(`${JSON.stringify({ actor: 'a-one', pass })}\n`)
  assert.deepEqual(JSON.parse(await lines.read(1)), { ok: true })
  streams.sleep()
  assert.deepEqual(JSON.parse(await lines.read(1)), { op: 'sleep' })
})
