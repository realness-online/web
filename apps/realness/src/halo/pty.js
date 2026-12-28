import { halo_pass_secret } from '#root/src/sign-on/node/halo-secret.js'
import { randomUUID as random_uuid } from 'node:crypto'
import { createServer as create_server } from 'node:net'
import { NotFound } from './errors.js'
import { logger } from './log.js'
import { PTY_PORT } from './actors.js'
import { verify_halo_pass } from '#root/src/sign-on/node/halo-pass.js'
import { can } from '#root/src/can/can.js'
import * as vsock from './vsock.js'
import { ACTOR } from '#root/lib/actor-states.js'

const HELLO_LIMIT_BITS = 16
const DEFAULT_ROWS = 24
const HELLO_SECONDS = 30
/** A terminal with no bytes either way for this long stops holding the halo. */
const QUIET_MS = 60_000

const LOG = logger('pty')
const HELLO_LIMIT = 1 << HELLO_LIMIT_BITS
/** A split pane's session: the guest's realness-pty accepts the same names. */
const SESSION = /^[a-z0-9][a-z0-9-]{0,15}$/

const reject = (client, message) => {
  LOG.warn(`pty refused: ${message}`)
  client.end(`${JSON.stringify({ error: message })}\n`)
}

/** The attached terminal sockets, so the halo can tell them before it sleeps. */
export const terminal_streams = () => {
  const clients = new Set()
  return {
    add(client) {
      clients.add(client)
      client.once('close', () => clients.delete(client))
    },
    sleep() {
      const notice = `${JSON.stringify({ op: 'sleep' })}\n`
      for (const client of clients) if (!client.destroyed) client.write(notice)
    }
  }
}

/**
 * Start the actor for its terminal. Startup still fails when Pi does not
 * start, but a VM that is up keeps its shell: the terminal attaches there,
 * where the person can see what went wrong, instead of never opening.
 */
const running_or_shell = async (store, id) => {
  try {
    await store.ensure_running(id)
  } catch (error) {
    let state
    try {
      ;({ state } = store.get(id))
    } catch {}
    if (state !== ACTOR.states.running) throw error
    LOG.warn(`pty attaching to ${id}'s shell without Pi: ${error.message}`)
  }
}

const handle = async (
  store,
  client,
  { hello_seconds, quiet_ms, streams },
  terminal_clients
) => {
  client.setNoDelay(true)
  const lines = new vsock.Lines(client, HELLO_LIMIT)
  let hello
  try {
    hello = await lines.read(hello_seconds)
  } catch {
    return client.destroy()
  }
  if (hello === null) return
  if (hello.length >= HELLO_LIMIT)
    return reject(client, 'hello line is too long')

  let id, cols, rows, pass, session
  try {
    const request = JSON.parse(hello)
    ;({ actor: id, pass, session = null } = request)
    if (
      session !== null &&
      !(typeof session === 'string' && SESSION.test(session))
    )
      throw new Error('session must be a short lowercase name')
    cols = Number.parseInt(request.cols || 80, 10)
    rows = Number.parseInt(request.rows || DEFAULT_ROWS, 10)
    if (Number.isNaN(cols) || Number.isNaN(rows))
      throw new Error('cols and rows must be numbers')
  } catch (error) {
    return reject(client, `bad hello: ${error.message}`)
  }
  if (typeof id !== 'string' || !id)
    return reject(client, 'hello needs an actor id')

  let record
  try {
    const owner = verify_halo_pass(pass, halo_pass_secret()).phone
    record = store.get(id)
    if (
      record.owner !== owner ||
      !can({ phone: owner }, 'get', `people/${owner}/harnesses/${id}`)
    )
      throw new NotFound(id)
  } catch (error) {
    return reject(
      client,
      error instanceof NotFound ? `no such actor ${id}` : error.message
    )
  }

  if (client.destroyed) return
  let guest
  let ended = false
  let working = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let quiet_timer
  const connection = `connection:${random_uuid()}`
  terminal_clients.set(id, (terminal_clients.get(id) ?? 0) + 1)
  const end = () => {
    if (ended) return
    ended = true
    client.destroy()
    guest?.socket.destroy()
    const remaining = terminal_clients.get(id) - 1
    if (remaining) terminal_clients.set(id, remaining)
    else terminal_clients.delete(id)
    clearTimeout(quiet_timer)
    if (working) store.end_work(id, connection)
  }
  client.on('close', end)
  client.on('error', end)
  try {
    await running_or_shell(store, id)
    if (ended || client.destroyed) return end()
    guest = await vsock.connect(record.pty_path ?? record.vsock_path, PTY_PORT)
    if (ended || client.destroyed) {
      guest.socket.destroy()
      return end()
    }
  } catch (error) {
    reject(client, error.message)
    return end()
  }

  LOG.info(`pty attached to ${id} from ${client.remoteAddress}`)
  streams.add(client)
  const active = () => {
    if (ended) return
    if (!working) store.begin_work(id, connection)
    working = true
    clearTimeout(quiet_timer)
    quiet_timer = setTimeout(() => {
      working = false
      store.end_work(id, connection)
    }, quiet_ms)
  }
  let typed = false
  const input = () => {
    typed = true
    active()
  }
  const output = () => {
    if (typed) active()
  }
  const leftover = lines.rest()
  const early = guest.lines.rest()
  client.on('data', input)
  guest.socket.on('data', output)
  if (leftover.length) input()
  if (session)
    guest.socket.write(`${JSON.stringify({ op: 'session', name: session })}\n`)
  guest.socket.write(`${JSON.stringify({ op: 'resize', cols, rows })}\n`)
  client.write('{"ok": true}\n')
  if (early.length) client.write(early)
  if (leftover.length) guest.socket.write(leftover)
  client.pipe(guest.socket)
  guest.socket.pipe(client)
  guest.socket.on('close', end)
  guest.socket.on('error', end)
  guest.socket.once('close', () => LOG.info(`pty detached from ${id}`))
}

export const make_server = (
  store,
  {
    hello_seconds = HELLO_SECONDS,
    quiet_ms = QUIET_MS,
    streams = terminal_streams()
  } = {}
) => {
  const terminal_clients = new Map()
  return create_server(client => {
    handle(
      store,
      client,
      { hello_seconds, quiet_ms, streams },
      terminal_clients
    ).catch(error => {
      LOG.error(`pty failed`, error)
      client.destroy()
    })
  })
}
