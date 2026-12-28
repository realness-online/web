import {
  readFileSync as read_file_sync,
  realpathSync as realpath_sync,
  statSync as stat_sync
} from 'node:fs'
import {
  createServer as create_server,
  request as http_request
} from 'node:http'
import { halo_pass_secret } from '#root/src/sign-on/node/halo-secret.js'
import { connect } from 'node:net'
import { extname, join, sep } from 'node:path'
import {
  BadRequest,
  Full,
  HALO_FAILURES,
  NoCredit,
  NotFound,
  Parking
} from './errors.js'
import { verify_halo_pass } from '#root/src/sign-on/node/halo-pass.js'
import { limit_path } from '#root/src/files/paths.js'
import { can } from '#root/src/can/can.js'
import { app_auth, ENTER, without_app_cookie } from './app-auth.js'
import { logger } from './log.js'
import { read_layout, write_layout } from './layout.js'
import { chat_handlers } from './chat.js'
import { startup_handlers } from './startup.js'
import * as vsock from './vsock.js'
import { HTTP } from '#root/lib/http.js'
import { halo_code } from '#root/lib/code-stamp.js'
import { LOOP } from '#root/lib/loop-states.js'
import { CRASHED } from './apps.js'

const BASE64_BLOCK = 4
const MAX_PATHS = 100

const LOG = logger('server')
const EXEC_TIMEOUT_MAX = 1800
const PARKING_RETRY_S = 5
/** realness-chat listens here in the guest (realness-chat.service). */
const CHAT_PORT = 55

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm'
}

const send = (response, status, headers, body) => {
  response.writeHead(status, { ...headers, 'content-length': body.length })
  response.end(body)
}

const json = (response, status, payload) => {
  if (status === HTTP.NO_CONTENT)
    return send(response, HTTP.NO_CONTENT, {}, Buffer.alloc(0))
  send(
    response,
    status,
    { 'content-type': 'application/json' },
    Buffer.from(`${JSON.stringify(payload, null, 2)}\n`)
  )
}

const plain = (response, status, message) =>
  send(
    response,
    status,
    { 'content-type': 'text/plain; charset=utf-8' },
    Buffer.from(`${message}\n`)
  )

const read_body = request =>
  new Promise((done, fail) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => done(Buffer.concat(chunks)))
    request.on('error', fail)
  })

/** The body as a JSON object; an empty body is {}. */
const read_json = async request => {
  const raw = await read_body(request)
  if (!raw.length) return {}
  let payload
  try {
    payload = JSON.parse(raw)
  } catch (error) {
    throw new BadRequest(`body is not JSON: ${error.message}`)
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload))
    throw new BadRequest('body must be a JSON object')
  return payload
}

/**
 * A file from a published tree. A directory serves index.html; a bare name its .html.
 * @param {RouteStore} store
 * @param {import('node:http').ServerResponse} response
 * @param {string} id
 * @param {string} rel
 */
const site = (store, response, id, rel) => {
  const root = store.published_site(id)
  if (!root)
    return plain(response, HTTP.NOT_FOUND, `nothing published for ${id}`)
  const real_root = realpath_sync(root)
  const inside = path => path === real_root || path.startsWith(real_root + sep)
  const is = (path, kind) => {
    try {
      return stat_sync(path)[kind]()
    } catch {
      return false
    }
  }
  let target
  try {
    target = join(real_root, decodeURIComponent(rel))
  } catch {
    return plain(response, HTTP.BAD_REQUEST, 'bad path encoding')
  }
  if (!inside(target))
    return plain(
      response,
      HTTP.FORBIDDEN,
      'that path leaves the published site'
    )
  if (is(target, 'isDirectory')) target = join(target, 'index.html')
  else if (!is(target, 'isFile') && is(`${target}.html`, 'isFile'))
    target = `${target}.html`
  if (!is(target, 'isFile'))
    return plain(response, HTTP.NOT_FOUND, `no ${rel} in ${id}`)
  if (!inside(realpath_sync(target)))
    return plain(
      response,
      HTTP.FORBIDDEN,
      'that path leaves the published site'
    )
  send(
    response,
    HTTP.OK,
    {
      'content-type':
        CONTENT_TYPES[extname(target).toLowerCase()] ??
        'application/octet-stream',
      'cache-control': 'no-store'
    },
    read_file_sync(target)
  )
}

/** @param {RouteStore} store */
const health = store => {
  const seed = store.seed_status()
  const counts = {}
  for (const record of store.list())
    counts[record.state] = (counts[record.state] ?? 0) + 1
  return {
    ok: true,
    runtime: store.runtime,
    code: halo_code(),
    seed: {
      built: seed.built,
      code: seed.code ?? null,
      matches: seed.matches,
      mismatches: seed.mismatches,
      machine_id: seed.record?.machine_id ?? null,
      boot_id: seed.record?.boot_id ?? null,
      created: seed.record?.created ?? null
    },
    actors: counts
  }
}

const shell_options = payload => {
  if (
    payload.env !== undefined &&
    (payload.env === null ||
      Array.isArray(payload.env) ||
      typeof payload.env !== 'object' ||
      !Object.entries(payload.env).every(
        ([key, value]) =>
          key.length > 0 &&
          !key.includes('=') &&
          !key.includes('\0') &&
          typeof value === 'string' &&
          !value.includes('\0')
      ))
  )
    throw new BadRequest(
      'env must contain string values and valid environment names'
    )
  if (
    payload.inherit_env !== undefined &&
    typeof payload.inherit_env !== 'boolean'
  )
    throw new BadRequest('inherit_env must be a boolean')
  if (
    payload.spill !== undefined &&
    (!payload.spill ||
      !Number.isInteger(payload.spill.afterBytes) ||
      payload.spill.afterBytes < 0 ||
      !Number.isInteger(payload.spill.afterLines) ||
      payload.spill.afterLines < 0)
  )
    throw new BadRequest('spill thresholds must be non-negative integers')
  return {
    env: payload.env,
    inherit_env: payload.inherit_env,
    spill: payload.spill && {
      afterBytes: payload.spill.afterBytes,
      afterLines: payload.spill.afterLines
    }
  }
}

/**
 * @param {RouteStore} store
 * @param {import('node:http').IncomingMessage} request
 * @param {string} id
 * @param {import('node:http').ServerResponse} response
 */
const exec = async (store, request, id, response) => {
  const payload = await read_json(request)
  if (payload.stream !== undefined && typeof payload.stream !== 'boolean')
    throw new BadRequest('stream must be a boolean')
  const stdin_b64 = payload.stdin_b64 || ''
  if (typeof stdin_b64 !== 'string')
    throw new BadRequest('stdin_b64 must be a base64 string')
  if (
    !/^[A-Za-z0-9+/]*={0,2}$/.test(stdin_b64) ||
    stdin_b64.length % BASE64_BLOCK
  )
    throw new BadRequest('stdin_b64 is not base64')
  const timeout = payload.timeout ?? null
  if (
    timeout !== null &&
    (typeof timeout !== 'number' ||
      !(
        (timeout > 0 || (payload.stream === true && timeout === 0)) &&
        timeout <= EXEC_TIMEOUT_MAX
      ))
  )
    throw new BadRequest(
      `timeout must be seconds, 0 < t <= ${EXEC_TIMEOUT_MAX}`
    )

  const options = {
    cwd: payload.cwd ?? null,
    stdin: Buffer.from(stdin_b64, 'base64'),
    timeout,
    ...(payload.stream === true ? shell_options(payload) : {})
  }
  if (payload.stream !== true) return store.exec(id, payload.argv, options)

  const stopping = new AbortController()
  const stop = () => {
    if (!response.writableEnded) stopping.abort()
  }
  response.on('close', stop)
  response.writeHead(HTTP.OK, {
    'content-type': 'application/x-ndjson',
    'cache-control': 'no-store'
  })
  try {
    const result = await store.exec_stream(id, payload.argv, {
      ...options,
      signal: stopping.signal,
      on_output: chunk => {
        response.write(
          `${JSON.stringify({
            type: 'output',
            stream: chunk.stream,
            data_b64: chunk.data.toString('base64')
          })}\n`
        )
      }
    })
    response.end(
      `${JSON.stringify({
        type: 'exit',
        exit_code: result.exit_code,
        ...(result.error ? { error: result.error } : {}),
        ...(result.spill_path ? { spill_path: result.spill_path } : {})
      })}\n`
    )
  } catch (error) {
    if (!stopping.signal.aborted) throw error
  } finally {
    response.off('close', stop)
  }
}

const APP_HALO = /^(app-[0-9a-f]{12})\.localhost$/
const app_of_host = header =>
  APP_HALO.exec((header ?? '').split(':')[0])?.[1] ?? null

/**
 * The app's record if this request may reach it now; otherwise the reason.
 * A private app is 404 to everyone but its owner, so strangers learn nothing.
 */
const app_target = (apps, auth, id, request) => {
  let record
  try {
    record = apps.record(id)
  } catch {
    return { status: HTTP.NOT_FOUND, message: `no app ${id}` }
  }
  if (record.kind === 'site')
    return { status: HTTP.NOT_FOUND, message: `no app ${id}` }
  if (!record.public && auth.owner(request.headers.cookie, id) !== record.owner)
    return { status: HTTP.NOT_FOUND, message: `no app ${id}` }
  if (record.state === CRASHED)
    return {
      status: HTTP.UNAVAILABLE,
      message: `${id} crashed; see its status`
    }
  return { record }
}

/** The request's headers for the app: our cookie gone, forwarding added. */
const forwarded = request => {
  const headers = {
    ...request.headers,
    'x-forwarded-for': request.socket.remoteAddress,
    'x-forwarded-host': request.headers.host ?? ''
  }
  const cookie = without_app_cookie(request.headers.cookie)
  if (cookie) headers.cookie = cookie
  else delete headers.cookie
  return headers
}

/** A ticket from POST /v1/apps/<id>/enter becomes the owner's cookie, on the app's halo. */
const enter_app = (auth, id, url, response) => {
  const cookie = auth.enter(url.searchParams.get('ticket') ?? '', id)
  if (!cookie)
    return plain(
      response,
      HTTP.FORBIDDEN,
      'that link is used or expired; ask for a new one'
    )
  send(
    response,
    HTTP.FOUND,
    { 'set-cookie': cookie, location: '/', 'cache-control': 'no-store' },
    Buffer.alloc(0)
  )
}

const proxy_app = (apps, auth, id, request, response) => {
  const url = new URL(request.url, 'http://app')
  if (url.pathname === ENTER) {
    request.resume()
    return enter_app(auth, id, url, response)
  }
  const { record, status, message } = app_target(apps, auth, id, request)
  if (!record) {
    request.resume()
    return plain(response, status, message)
  }
  const upstream = http_request(
    {
      host: record.address,
      port: record.port,
      method: request.method,
      path: request.url,
      headers: forwarded(request)
    },
    reply => {
      response.writeHead(reply.statusCode, reply.rawHeaders)
      reply.pipe(response)
    }
  )
  upstream.on('error', error => {
    if (response.headersSent) return response.destroy()
    plain(
      response,
      HTTP.BAD_GATEWAY,
      `${id} is not answering: ${/** @type {NodeJS.ErrnoException} */ (error).code ?? error.message}`
    )
  })
  request.pipe(upstream)
}

/** A WebSocket (or any) upgrade: replay the request head, then splice the sockets. */
const upgrade_app = (apps, auth, request, socket, head) => {
  const id = app_of_host(request.headers.host)
  const { record } = id ? app_target(apps, auth, id, request) : {}
  if (!record)
    return socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n')
  const upstream = connect(record.port, record.address, () => {
    const lines = [`${request.method} ${request.url} HTTP/1.1`]
    for (const [name, value] of Object.entries(forwarded(request)))
      for (const one of [value].flat()) lines.push(`${name}: ${one}`)
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head?.length) upstream.write(head)
    upstream.pipe(socket).pipe(upstream)
  })
  const close = () => {
    upstream.destroy()
    socket.destroy()
  }
  upstream.on('error', close)
  socket.on('error', close)
}

const APP_TREE = '/realness/work/'
/** A path inside the actor's work tree, with no NUL to cut it short. */
const in_app_tree = path =>
  typeof path === 'string' &&
  path.length > APP_TREE.length &&
  path.startsWith(APP_TREE) &&
  !path.includes('\0')

const start_app = async (store, apps, owner, actor, request) => {
  const payload = await read_json(request)
  const { path } = payload
  if (typeof payload.actor !== 'string')
    throw new BadRequest('actor must be an actor id')
  if (
    typeof path !== 'string' ||
    !in_app_tree(path) ||
    path.split('/').includes('..')
  )
    throw new BadRequest(
      'path must sit under /realness/work, with no .. segments'
    )
  const { id } = actor(payload.actor)
  if (!can({ phone: owner }, 'write', `people/${owner}/harnesses/${id}`))
    throw new NotFound(id)
  return apps.start_from(dest => store.copy_out(id, path, dest), {
    owner,
    actor: id,
    path
  })
}

/** The actor chat API: events, limit, message, command. */
const route_chat = (
  chat,
  { actor, id, kind, method, owner, path, request, response, what, extra }
) => {
  if (!chat || !path.startsWith('/v1/actors/') || kind !== 'chat') return false
  actor(id)
  if (extra === undefined && what === 'events' && method === 'GET') {
    chat.events(id, response)
    return true
  }
  if (extra === undefined && what === 'limit' && method === 'GET') {
    chat.limit(id, response)
    return true
  }
  if (
    extra === undefined &&
    (what === 'message' || what === 'command') &&
    method === 'POST'
  ) {
    if (!can({ phone: owner }, 'write', `people/${owner}/harnesses/${id}`))
      throw new NotFound(id)
    if (what === 'message') chat.message(id, request, response)
    else chat.command(id, request, response)
    return true
  }
  throw new NotFound(id)
}

/**
 * The tab's session log, offered to an actor so it continues the same session.
 * The log lands in the actor's harness before the next chat message arrives.
 */
const route_session_log = ({
  chat,
  extra,
  id,
  kind,
  method,
  owner,
  request,
  response,
  store,
  what
}) => {
  if (kind !== 'session' || what !== 'log' || extra !== undefined) return false
  if (method !== 'POST') throw new NotFound(id)
  if (!can({ phone: owner }, 'write', `people/${owner}/harnesses/${id}`))
    throw new NotFound(id)
  chat.session_log(id, request, response)
  return true
}

/** The loop API: list and stop. */
const route_loops = async (loops, { actor, method, owner, path, response }) => {
  if (!path.startsWith('/v1/loops')) return false
  if (!loops) throw new NotFound('loops')
  if (path === '/v1/loops' && method === 'GET') {
    json(response, HTTP.OK, { loops: loops.of_owner(owner) })
    return true
  }
  if (path.startsWith('/v1/loops/') && method === 'POST') {
    const [id, action] = path.slice('/v1/loops/'.length).split('/')
    if (action !== 'stop' || !loops.loops[id]) throw new NotFound(id)
    actor(id)
    if (loops.loops[id].status !== LOOP.states.running) {
      json(response, HTTP.CONFLICT, {
        error: `loop is ${loops.loops[id].status}`
      })
      return true
    }
    await loops.stop(id, 'owner')
    json(
      response,
      HTTP.OK,
      loops.of_owner(owner).find(loop => loop.id === id)
    )
    return true
  }
  return false
}

/** The app API: list, start, status, enter, visibility, stop. */
const route_apps = async (
  apps,
  { actor, auth, method, owner, path, request, response, store }
) => {
  if (!path.startsWith('/v1/apps')) return false
  if (!apps) throw new NotFound('apps')
  if (path === '/v1/apps' && method === 'GET') {
    json(response, HTTP.OK, {
      apps: apps.list().filter(record => record.owner === owner)
    })
    return true
  }
  if (path === '/v1/apps' && method === 'POST') {
    json(
      response,
      HTTP.CREATED,
      await start_app(store, apps, owner, actor, request)
    )
    return true
  }
  if (!path.startsWith('/v1/apps/')) return false
  const [id, action] = path.slice('/v1/apps/'.length).split('/')
  const record = apps.record(id)
  if (record.owner !== owner) throw new NotFound(id)
  if (method === 'GET' && !action) {
    json(response, HTTP.OK, await apps.status(id))
    return true
  }
  if (method === 'POST' && action === 'enter') {
    request.resume()
    const port = request.headers.host?.split(':')[1]
    json(response, HTTP.OK, {
      url: `http://${id}.localhost${port ? `:${port}` : ''}${ENTER}?ticket=${auth.issue(owner, id)}`
    })
    return true
  }
  if (method === 'POST' && action === 'visibility') {
    const payload = await read_json(request)
    if (typeof payload.public !== 'boolean')
      throw new BadRequest('public must be true or false')
    json(response, HTTP.OK, await apps.set_public(id, payload.public))
    return true
  }
  if (method === 'DELETE' && !action) {
    await apps.stop(id)
    json(response, HTTP.NO_CONTENT)
    return true
  }
  return false
}

/**
 * GET /v1/actors, /v1/exports, /s/<id>/..., and one actor's trace or record.
 * @param {Omit<RouteCall, 'request'> & { owns: (record: { owner: string | null }) => boolean, url: URL }} call
 */
const route_reads = ({
  actor,
  method,
  owns,
  owner,
  path,
  response,
  store,
  url
}) => {
  if (method !== 'GET') return false
  if (path === '/v1/actors') {
    json(response, HTTP.OK, { actors: store.list().filter(owns) })
    return true
  }
  if (path === '/v1/exports') {
    json(response, HTTP.OK, {
      exports: store
        .exports()
        .filter(
          item =>
            item.actor?.owner === owner &&
            can({ phone: owner }, 'get', `people/${owner}/harnesses/${item.id}`)
        )
    })
    return true
  }
  if (url.pathname.startsWith('/s/')) {
    const [id, ...parts] = url.pathname.slice(3).split('/')
    site(store, response, id, parts.join('/'))
    return true
  }
  if (!path.startsWith('/v1/actors/')) return false
  const [id, action] = path.slice('/v1/actors/'.length).split('/')
  actor(id)
  if (action === 'trace') {
    json(response, HTTP.OK, { events: store.trace_of(id) })
    return true
  }
  if (action === 'layout') {
    json(response, HTTP.OK, { layout: read_layout(store.get(id).dir) })
    return true
  }
  if (action === undefined) {
    json(response, HTTP.OK, store.get(id))
    return true
  }
  return false
}

/**
 * POST /v1/actors to create or restore, and the per-actor actions.
 * @param {RouteCall} call
 */
const route_actor_writes = async ({
  actor,
  method,
  owner,
  path,
  request,
  response,
  store
}) => {
  if (method !== 'POST') return false
  if (path === '/v1/actors') {
    const payload = await read_json(request)
    if (!can({ phone: owner }, 'write', `people/${owner}/harnesses`))
      throw new NotFound('actor')
    const paths = payload.paths ?? null
    if (
      paths !== null &&
      (!Array.isArray(paths) ||
        paths.length > MAX_PATHS ||
        !paths.every(limit_path))
    )
      throw new BadRequest('paths must be relative paths without secrets')
    if (payload.restore_from === undefined || payload.restore_from === null) {
      json(response, HTTP.CREATED, await store.create(owner, { paths }))
      return true
    }
    if (typeof payload.restore_from !== 'string' || !payload.restore_from)
      throw new BadRequest('restore_from must be an export id')
    json(
      response,
      HTTP.CREATED,
      await store.restore(payload.restore_from, owner)
    )
    return true
  }
  if (!path.startsWith('/v1/actors/')) return false
  const [id, action] = path.slice('/v1/actors/'.length).split('/')
  actor(id)
  if (!can({ phone: owner }, 'write', `people/${owner}/harnesses/${id}`))
    throw new NotFound(id)
  if (action === 'exec') {
    const result = await exec(store, request, id, response)
    if (result !== undefined) json(response, HTTP.OK, result)
    return true
  }
  if (action === 'idle') {
    const payload = await read_json(request)
    const tier = payload.tier || 'memory'
    if (typeof tier !== 'string') throw new BadRequest('tier must be a string')
    json(response, HTTP.OK, await store.idle(id, tier))
    return true
  }
  if (action === 'reload') {
    json(response, HTTP.OK, await store.reload(id))
    return true
  }
  if (action === 'layout') {
    const payload = await read_json(request)
    json(response, HTTP.OK, {
      layout: write_layout(store.get(id).dir, payload.layout)
    })
    return true
  }
  if (action === 'export') {
    json(response, HTTP.OK, await store.export(id))
    return true
  }
  if (action === 'publish') {
    const payload = await read_json(request)
    const tree = payload.path ?? '/realness/site'
    if (typeof tree !== 'string') throw new BadRequest('path must be a string')
    json(response, HTTP.OK, await store.publish(id, tree || '/realness/site'))
    return true
  }
  return false
}

const route = async (
  { store, apps, auth, loops, chat, startup },
  request,
  response
) => {
  const url = new URL(request.url, 'http://halo')
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const { method } = request

  const app_id = apps && app_of_host(request.headers.host)
  if (app_id) return proxy_app(apps, auth, app_id, request, response)
  const [label, ...rest] = (request.headers.host ?? '').split(':')[0].split('.')
  if (
    method === 'GET' &&
    rest.join('.') === 'localhost' &&
    label.startsWith('a-')
  )
    return site(store, response, label, url.pathname.replace(/^\/+/, ''))

  if (method === 'GET' && path === '/v1/health')
    return json(response, HTTP.OK, health(store))

  let owner
  if (path.startsWith('/v1/')) {
    const pass = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
    try {
      owner = verify_halo_pass(pass, halo_pass_secret()).phone
    } catch {
      return json(response, HTTP.UNAUTHORIZED, {
        error: 'valid halo pass required'
      })
    }
  }
  const owns = record =>
    record.owner === owner &&
    can(
      { phone: owner },
      'get',
      `people/${record.owner}/harnesses/${record.id}`
    )
  const actor = id => {
    const record = store.get(id)
    if (!owns(record)) throw new NotFound(id)
    return record
  }

  if (method === 'POST' && path === '/v1/startup')
    return startup.start(owner, await read_json(request), response)

  const context = {
    actor,
    auth,
    method,
    owner,
    path,
    request,
    response,
    store
  }
  const [id, kind, what, extra] = path.startsWith('/v1/actors/')
    ? path.slice('/v1/actors/'.length).split('/')
    : []
  if (route_chat(chat, { ...context, extra, id, kind, what })) return
  if (route_session_log({ ...context, chat, extra, id, kind, what })) return
  if (await route_loops(loops, context)) return
  if (await route_apps(apps, context)) return

  if (route_reads({ actor, method, owns, owner, path, response, store, url }))
    return

  if (
    await route_actor_writes({
      actor,
      method,
      owner,
      path,
      request,
      response,
      store
    })
  )
    return

  if (method === 'DELETE' && path.startsWith('/v1/actors/')) {
    const id = path.split('/').at(-1)
    actor(id)
    if (!can({ phone: owner }, 'delete', `people/${owner}/harnesses/${id}`))
      throw new NotFound(id)
    await store.destroy(id)
    return json(response, HTTP.NO_CONTENT)
  }

  request.resume()
  json(response, HTTP.NOT_FOUND, { error: `no route for ${method} ${path}` })
}

/**
 * The store methods the halo server asks for, and nothing else.
 *
 * `ActorStore` satisfies this as written, so nothing at the call site changes.
 * Naming it lets a stand-in provide just these rather than all of
 * ActorStore's fields, and it documents the seam: routes use most of them,
 * startup adds `ensure_running`, and chat adds `begin_work`,
 * `end_work`, and `first_turn`. Derived from ActorStore, so a renamed method
 * fails here rather than at runtime.
 * @typedef {Pick<import('./actors.js').HaloStore, 'begin_work' | 'copy_out' | 'create' | 'destroy' | 'end_work' | 'ensure_running' | 'exec' | 'exec_stream' | 'export' | 'exports' | 'first_turn' | 'get' | 'idle' | 'list' | 'publish' | 'published_site' | 'receive_log' | 'reload' | 'restore' | 'runtime' | 'seed_status' | 'trace_of'>} RouteStore
 */

/**
 * What every actor route is handed: the request, who asked, and the store.
 * `actor(id)` reads a record the owner holds, or throws NotFound.
 * @typedef {object} RouteCall
 * @property {(id: string) => import('./actors.js').Actor} actor
 * @property {string} method
 * @property {string} owner
 * @property {string} path
 * @property {import('node:http').IncomingMessage} request
 * @property {import('node:http').ServerResponse} response
 * @property {RouteStore} store
 */

/**
 * `apps` is an AppStore; without one, /v1/apps answers 404.
 * @param {RouteStore} store
 * @param {import('./apps.js').AppStore | null} [apps]
 * @param {object | null} [auth]
 * @param {import('./loops.js').Loops | null} [loops]
 * @param {object} [options]
 * @param {(record: import('./actors.js').Actor) => Promise<{ socket: object, lines: object }>} [options.connect_chat]
 * @param {((record: import('./actors.js').Actor) => Promise<object>) | null} [options.limits]
 * @param {number} [options.idle_ms] how long a quiet chat watch may hold its stream
 */
export const make_server = (
  store,
  apps = null,
  auth = apps && app_auth(halo_pass_secret()),
  loops = null,
  {
    connect_chat = record => vsock.connect(record.vsock_path, CHAT_PORT),
    limits = null,
    idle_ms = undefined
  } = {}
) => {
  const chat = chat_handlers({ store, connect: connect_chat, limits, idle_ms })
  const startup = startup_handlers({ store })
  const server = create_server(async (request, response) => {
    try {
      await route(
        { store, apps, auth, loops, chat, startup },
        request,
        response
      )
    } catch (error) {
      request.resume()
      if (response.headersSent) {
        LOG.warn(`request failed mid-stream: ${error.message}`)
        return response.destroy()
      }
      if (error instanceof BadRequest)
        return json(response, HTTP.BAD_REQUEST, { error: error.message })
      if (error instanceof NotFound)
        return json(response, HTTP.NOT_FOUND, { error: 'no such actor' })
      if (error instanceof Full)
        return json(response, HTTP.UNAVAILABLE, { error: error.message })
      if (error instanceof NoCredit)
        return json(response, HTTP.PAYMENT_REQUIRED, { error: error.message })
      if (error instanceof Parking) {
        response.setHeader('retry-after', String(PARKING_RETRY_S))
        return json(response, HTTP.UNAVAILABLE, { error: error.message })
      }
      if (HALO_FAILURES.some(kind => error instanceof kind)) {
        LOG.warn(`request failed: ${error.message}`)
        return json(response, HTTP.INTERNAL_ERROR, { error: error.message })
      }
      LOG.error('request failed', error)
      json(response, HTTP.INTERNAL_ERROR, {
        error: `${error.name}: ${error.message}`
      })
    }
  })
  server.on('upgrade', (request, socket, head) =>
    apps ? upgrade_app(apps, auth, request, socket, head) : socket.destroy()
  )
  return server
}
