import { answer_release } from '#root/lib/release.js'
import {
  createServer as create_server,
  request as http_request
} from 'node:http'
import { issue_halo_pass } from '#root/src/sign-on/node/halo-pass.js'
import { accept, open_pty, pump, refuse } from '#root/lib/websocket.js'
import { HTTP } from '#root/lib/http.js'
import { make_views } from './views.js'

const PROTOCOL = 'realness'
const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24
const API_PORT = 8080
const RETRY_AFTER_S = 5
const MIB = 1_048_576
const VIEW_MIB = 4
const VIEW_BYTES = VIEW_MIB * MIB
const PREFLIGHT = {
  'access-control-allow-methods': 'GET, POST, DELETE',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '600'
}
const DROPPED = new Set([
  'authorization',
  'cookie',
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'origin'
])

/**
 * The token a browser offers as its second subprotocol, or null.
 * @param {string | undefined} header - Sec-WebSocket-Protocol
 * @returns {string | null}
 */
export const offered_token = header => {
  const [protocol, token, extra] = (header ?? '')
    .split(',')
    .map(part => part.trim())
  return protocol === PROTOCOL && token && !extra ? token : null
}

/**
 * Every person's sessions on one halo, until halos are chosen per person.
 * @param {string} address - halo:port, the terminal port
 * @param {number | string} [api_port]
 * @returns {() => { host: string, port: number, api_port: number }}
 */
export const one_halo = (address, api_port = API_PORT) => {
  const [host, port] = String(address ?? '').split(':')
  if (!host || !Number(port)) throw new Error('gate halo must be halo:port')
  return () => ({ host, port: Number(port), api_port: Number(api_port) })
}

/** @param {object} event - one NDJSON line */
const record = event => `${JSON.stringify(event)}\n`
const NDJSON = {
  'content-type': 'application/x-ndjson; charset=utf-8',
  'cache-control': 'no-store',
  'x-accel-buffering': 'no'
}

/**
 * A JSON body up to `limit` bytes, or null when it is larger or not JSON.
 * @param {import('node:http').IncomingMessage} request
 * @param {number} limit
 */
const json_body = (request, limit) =>
  new Promise(done => {
    const parts = []
    let size = 0
    request.on('data', part => {
      size += part.length
      if (size > limit) {
        done(null)
        request.destroy()
      } else parts.push(part)
    })
    request.on('end', () => {
      try {
        done(JSON.parse(Buffer.concat(parts).toString('utf8')))
      } catch {
        done(null)
      }
    })
    request.on('error', () => done(null))
  })

/**
 * The live view routes: follow, publish, and claim the pen. A follower
 * without `client=2` is an old tab that holds the stream while hidden; a 401
 * ends its reconnect loop.
 * @param {ReturnType<typeof make_views>} views
 * @param {string} path
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} phone
 */
const view_route = async (views, path, request, response, phone) => {
  const json = (status, body) =>
    response
      .writeHead(status, { 'content-type': 'application/json' })
      .end(JSON.stringify(body))
  if (request.method === 'GET' && path === '/v1/view') {
    if (
      new URL(request.url ?? '', 'http://gate').searchParams.get('client') !==
      '2'
    )
      return json(HTTP.UNAUTHORIZED, { error: 'reload for the new app' })
    response.writeHead(HTTP.OK, NDJSON)
    response.write(record(views.current(phone)))
    const stop = views.follow(phone, event => response.write(record(event)))
    response.on('close', stop)
    return
  }
  const body = await json_body(request, VIEW_BYTES)
  const writer = typeof body?.writer === 'string' ? body.writer : ''
  if (request.method !== 'POST' || !writer)
    return json(HTTP.BAD_REQUEST, { error: 'needs a writer' })
  if (path === '/v1/view/claim') {
    views.claim(phone, writer)
    return json(HTTP.OK, { writer })
  }
  if (!Array.isArray(body.lines) || !Number.isInteger(body.tail))
    return json(HTTP.BAD_REQUEST, { error: 'needs lines and a tail' })
  if (!views.publish(phone, { writer, tail: body.tail, lines: body.lines }))
    return json(HTTP.CONFLICT, views.current(phone))
  return json(HTTP.OK, { tail: body.tail })
}

/**
 * Forward one browser call to the halo API under a halo pass; streams both ways.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {{ host: string, port: number, api_port: number }} where
 * @param {string} pass
 * @param {boolean} [streaming] headers are already sent: a refusal becomes an error record
 */
/** Connection-level failures: nothing is listening yet, not a refusal. */
const UNREACHABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'ETIMEDOUT'
])

/**
 * Pass one API call to the actor's halo with a halo pass in place of the
 * person's. Resolves when the reply is sent; rejects when the halo cannot be
 * reached, saying why through `unreachable`.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {{ host: string, api_port: number }} where the halo serving the actor
 * @param {string} pass halo pass for this call
 * @param {{ streaming?: boolean, unreachable?: () => string }} [options] streaming: the reply is already a record stream
 * @returns {Promise<void>}
 */
const forward = (
  request,
  response,
  where,
  pass,
  { streaming = false, unreachable = () => 'halo unreachable' } = {}
) =>
  /** @type {Promise<void>} */
  (
    new Promise(done => {
      const headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) => !DROPPED.has(name))
      )
      const upstream = http_request(
        {
          host: where.host,
          port: where.api_port,
          method: request.method ?? 'GET',
          path: request.url ?? '/',
          headers: { ...headers, authorization: `Bearer ${pass}` }
        },
        reply => {
          if (streaming) {
            if (reply.statusCode === HTTP.OK) reply.pipe(response)
            else {
              const parts = []
              reply.on('data', part => parts.push(part))
              reply.on('end', () =>
                response.end(
                  record({
                    type: 'error',
                    text: `${reply.statusCode}: ${Buffer.concat(parts).toString('utf8').trim()}`
                  })
                )
              )
            }
            reply.on('end', done)
            return
          }
          response.writeHead(
            reply.statusCode ?? HTTP.BAD_GATEWAY,
            Object.fromEntries(
              Object.entries(reply.headers).filter(
                ([name]) =>
                  !DROPPED.has(name) && !name.startsWith('access-control-')
              )
            )
          )
          reply.pipe(response)
          reply.on('end', done)
        }
      )
      upstream.on('error', () => {
        const text = unreachable()
        if (streaming) {
          response.end(record({ type: 'error', text }))
          return done()
        }
        if (!response.headersSent)
          response.writeHead(HTTP.UNAVAILABLE, {
            'content-type': 'text/plain; charset=utf-8',
            'retry-after': String(RETRY_AFTER_S)
          })
        response.end(`${text}\n`)
        done()
      })
      response.on('close', () => upstream.destroy())
      request.pipe(upstream)
    })
  )

/**
 * @param {{
 *   identify: (token: string) => Promise<{ phone: string }>,
 *   halo_for: (who: { phone: string, actor?: string }) => { host: string, port: number, api_port: number } | Promise<{ host: string, port: number, api_port: number }>,
 *   secret: string,
 *   origins: string[],
 *   wake?: (options?: { watch?: (event: object) => void }) => Promise<void>,
 *   parked?: (() => Promise<boolean>) & { reset?: () => void },
 *   log?: (line: string) => void,
 *   views?: ReturnType<typeof make_views>,
 *   unreachable?: () => string,
 *   holds?: (who: { phone: string, actor: string }) => Promise<boolean>
 * }} options
 */
export const make_gate = ({
  identify,
  halo_for,
  secret,
  origins,
  wake = async () => {},
  parked = () => Promise.resolve(false),
  log = console.info,
  views = make_views(),
  unreachable = () => 'halo unreachable',
  holds = () => Promise.resolve(true)
}) => {
  const plain = (response, status, text) =>
    response
      .writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
      .end(text)
  const is_parked = () => parked().catch(() => false)
  /** The person typed in a sleeping terminal: wake the halo and say it is up. */
  const wake_route = async (request, response, path) => {
    if (request.method !== 'POST' || path !== '/v1/wake') return false
    try {
      await wake()
    } catch (error) {
      wake_failed(response, error)
      return true
    }
    parked.reset?.()
    plain(response, HTTP.OK, 'awake\n')
    return true
  }
  /** A parked halo answers startup with a sleep notice, so opening the terminal does not wake it. */
  const sleep_notice = response => {
    response.writeHead(HTTP.OK, NDJSON)
    response.write(record({ type: 'halo-sleeping' }))
    return response.end()
  }
  /** Startup progress shows the wake as its first stage; other calls just wait. */
  const startup_watch = response => event => {
    if (!response.headersSent) response.writeHead(HTTP.OK, NDJSON)
    response.write(record({ type: 'startup-stage', source: 'gate', ...event }))
  }
  /** The gate could not wake the halo: a streaming reply says so as a record. */
  const wake_failed = (response, error) => {
    log(`gate: wake failed: ${error.message}`)
    if (response.headersSent)
      return response.end(record({ type: 'error', text: error.message }))
    response.setHeader('retry-after', String(RETRY_AFTER_S))
    return plain(response, HTTP.UNAVAILABLE, `${error.message}\n`)
  }
  const server = create_server(async (request, response) => {
    if (answer_release(request, response)) return
    const path = new URL(request.url ?? '/', 'http://gate').pathname
    if (request.method === 'GET' && path === '/health')
      return plain(response, HTTP.OK, 'ok\n')
    if (!path.startsWith('/v1/'))
      return plain(response, HTTP.NOT_FOUND, 'no route\n')
    const { origin } = request.headers
    if (origin && !origins.includes(origin))
      return plain(response, HTTP.FORBIDDEN, 'origin not allowed\n')
    if (origin) response.setHeader('access-control-allow-origin', origin)
    response.setHeader('vary', 'origin')
    if (request.method === 'OPTIONS')
      return response.writeHead(HTTP.NO_CONTENT, PREFLIGHT).end()
    const token = /^Bearer (\S+)$/.exec(
      request.headers.authorization ?? ''
    )?.[1]
    if (!token) return plain(response, HTTP.UNAUTHORIZED, 'sign in first\n')
    let who
    try {
      who = await identify(token)
    } catch {
      return plain(response, HTTP.UNAUTHORIZED, 'sign in first\n')
    }
    if (path === '/v1/view' || path === '/v1/view/claim')
      return view_route(views, path, request, response, who.phone)
    if (await wake_route(request, response, path)) return
    const streaming = request.method === 'POST' && path === '/v1/startup'
    if (streaming && (await is_parked())) return sleep_notice(response)
    const watch = streaming ? startup_watch(response) : undefined
    const named = /^\/v1\/actors\/([^/]+)(?:\/|$)/.exec(path)?.[1]
    if (
      named &&
      !(await holds({ phone: who.phone, actor: named }).catch(() => true))
    )
      return plain(response, HTTP.NOT_FOUND, 'no such actor\n')
    try {
      await wake({ watch })
    } catch (error) {
      return wake_failed(response, error)
    }
    const actor = named
    try {
      await forward(
        request,
        response,
        await halo_for({ phone: who.phone, ...(actor ? { actor } : {}) }),
        issue_halo_pass(who, secret),
        { streaming: response.headersSent, unreachable }
      )
    } catch (error) {
      log(`gate: api refused: ${error.message}`)
      if (!response.headersSent) {
        response.writeHead(HTTP.UNAVAILABLE, {
          'content-type': 'text/plain; charset=utf-8',
          'retry-after': String(RETRY_AFTER_S)
        })
        response.end(`${unreachable()}\n`)
      }
    }
  })

  server.on('upgrade', async (request, socket) => {
    socket.on('error', () => socket.destroy())
    const url = new URL(request.url ?? '/', 'http://gate')
    if (url.pathname !== '/pty')
      return refuse(socket, HTTP.NOT_FOUND, 'no route\n')
    const key = request.headers['sec-websocket-key']
    const actor = url.searchParams.get('actor')
    if (!key || !actor)
      return refuse(
        socket,
        HTTP.BAD_REQUEST,
        'needs a websocket key and an actor\n'
      )
    const origin = request.headers.origin ?? ''
    if (!origins.includes(origin))
      return refuse(socket, HTTP.FORBIDDEN, 'origin not allowed\n')
    const token = offered_token(request.headers['sec-websocket-protocol'])
    if (!token) return refuse(socket, HTTP.UNAUTHORIZED, 'sign in first\n')

    let who
    try {
      who = await identify(token)
    } catch {
      return refuse(socket, HTTP.UNAUTHORIZED, 'sign in first\n')
    }

    try {
      await wake()
    } catch (error) {
      log(`gate: wake failed: ${error.message}`)
      return refuse(socket, HTTP.UNAVAILABLE, `${error.message}\n`)
    }

    let pty
    try {
      const where = await halo_for({ phone: who.phone, actor })
      pty = await open_pty(where, {
        actor,
        pass: issue_halo_pass(who, secret),
        cols: Number(url.searchParams.get('cols') ?? DEFAULT_COLS),
        rows: Number(url.searchParams.get('rows') ?? DEFAULT_ROWS),
        ...(url.searchParams.get('session')
          ? { session: url.searchParams.get('session') }
          : {})
      })
    } catch (error) {
      log(`gate: ${actor} refused: ${error.message}`)
      if (UNREACHABLE.has(error.code))
        return refuse(socket, HTTP.UNAVAILABLE, `${unreachable()}\n`)
      return refuse(socket, HTTP.BAD_GATEWAY, `${error.message}\n`)
    }

    accept(socket, key, PROTOCOL)
    pump(socket, pty)
  })

  return server
}
