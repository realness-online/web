/* eslint-disable no-await-in-loop -- Startup, polling, and teardown follow dependency order. */
import { spawn, execFileSync as exec_file_sync } from 'node:child_process'
import { existsSync as exists_sync } from 'node:fs'
import {
  mkdir,
  readFile as read_file,
  appendFile as append_file,
  writeFile as write_file
} from 'node:fs/promises'
import { get as http_get } from 'node:http'
import { get as https_get } from 'node:https'
import path from 'node:path'
import { product_paths } from '#root/src/settings/layout.js'
import { local_settings } from '#root/src/settings/environments.js'
import { out_path, sync_dir } from '#root/src/settings/output.js'
import { secret_path, sign_in_dir } from '#root/src/settings/secrets.js'
import { setTimeout as delay } from 'node:timers/promises'
import { person } from '#root/src/harness/settings.js'
import {
  cert_paths,
  host_label,
  host_names,
  keep_host_name,
  lan_address
} from '#root/src/control/host-name.js'
import { halo_current } from '#root/src/control/local-runtime.js'
import { actor_code } from '#root/lib/code-stamp.js'

const { root, frontend } = product_paths()
const project = `${root}/`
export const local_artifacts = out_path('local')
const secret_file = secret_path('halo-pass-secret')
const model_secret_file = secret_path('model-pass-secret')
/** @type {string | undefined} */
let mac_code
const REQUEST_TIMEOUT_MS = 3000
const START_TIMEOUT_MS = 300_000
const HALO_START_TIMEOUT_MS = 1_800_000
const POLL_MS = 500
const STOP_TIMEOUT_MS = 5000
const HTTP_OK = 200
/** The default HTTPS port, used when a URL leaves it out. */
const HTTPS_PORT = 443

/** lc3: `https://<host>.realness.online` once this host holds its certificate, else null. */
const host_origin = () => {
  try {
    const host = host_label()
    return exists_sync(cert_paths(host).cert)
      ? `https://${host_names(host).app}`
      : null
  } catch {
    return null
  }
}

/** With the host's certificate, its name is an allowed origin too. */
const origins = () => {
  const base = local_settings.cloud.services.origins
  const named = host_origin()
  return named ? `${base},${named}` : base
}

/**
 * lc3: point this host's names at its address and renew the certificate if
 * due. Never stops a start: no token, no network, or a refusal is a note.
 * REALNESS_HOST_REFRESH=off skips it, so tests never touch DNS or certificates.
 */
export const refresh_host_name = async (
  note = console.warn,
  env = process.env
) => {
  if (env.REALNESS_HOST_REFRESH === 'off') return null
  try {
    const kept = await keep_host_name()
    return kept
  } catch (error) {
    note(`host name not refreshed: ${error.message}`)
    return null
  }
}

/** How often the stack reads its LAN address. */
const ADDRESS_CHECK_MS = 300_000

/**
 * lc3: the names follow the address while the stack runs. Each check reads the
 * LAN address and refreshes only when it changed; a failed refresh retries on
 * the next check.
 * @param {{ signal?: AbortSignal, every_ms?: number, address?: () => string, refresh?: typeof refresh_host_name, env?: NodeJS.ProcessEnv }} [options]
 */
export const follow_host_name = ({
  signal,
  every_ms = ADDRESS_CHECK_MS,
  address = lan_address,
  refresh = refresh_host_name,
  env = process.env
} = {}) => {
  const read = () => {
    try {
      return address()
    } catch {
      return null
    }
  }
  let last = read()
  let busy = false
  const check = async () => {
    const now = read()
    if (busy || !now || now === last) return false
    busy = true
    const kept = await refresh(console.warn, env)
    busy = false
    if (kept) last = now
    return Boolean(kept)
  }
  if (env.REALNESS_HOST_REFRESH === 'off') return { check }
  const timer = setInterval(check, every_ms)
  timer.unref()
  signal?.addEventListener('abort', () => clearInterval(timer), { once: true })
  return { check }
}

/** vlt1: sync answers the owner's actors from this Mac's vault index. */
const vault_env = () => {
  const home = path.resolve(root, '..', '..')
  const owner = person(home)?.slice(1)
  if (!owner) return {}
  return {
    VAULT_DIR: path.join(home, 'vault'),
    QUARANTINE_DIR: path.join(home, 'quarantine'),
    ORGS_DIR: path.join(home, 'orgs'),
    VAULT_OWNER: owner
  }
}

/**
 * The person's own OpenRouter key, from the shell that starts the stack: the
 * proxy calls with it, and no free limit applies to their own money. It stays
 * in the proxy's environment; actors get only a model pass.
 * @param {NodeJS.ProcessEnv} env
 */
export const own_key = env => {
  const key = env.OPENROUTER_API_KEY?.trim()
  return key ? { OPENROUTER_API_KEY: key } : {}
}

/** The local proxy calls with the person's own key file, so no free limit applies. */
export const NO_FREE_LIMIT = {
  FREE_COST_PER_DAY: 'Infinity',
  FREE_COST_PER_MONTH: 'Infinity'
}

/**
 * Existing commands own each service; the launcher owns only its child process groups.
 * @param {NodeJS.ProcessEnv} [env]
 */
export const local_plan = (env = process.env) => {
  /** lc3: with its certificate, the app is served at the host's own name. */
  const named = host_origin()
  const secure = Boolean(named)
  const url = named ?? local_settings.origin
  const probe_url = secure
    ? `https://127.0.0.1:${local_settings.https_port}`
    : `http://127.0.0.1:${local_settings.http_port}`
  const identity = local_settings.cloud.project
  const sign_in_url = `http://127.0.0.1:${local_settings.sign_in_port}`
  return {
    url,
    services: [
      {
        name: 'sign-in',
        args: ['run', 'start:sign-in'],
        url: `${sign_in_url}/health`,
        env: {
          PORT: String(local_settings.sign_in_port),
          LISTEN: '127.0.0.1',
          SIGN_IN_DIR: sign_in_dir(),
          IDENTITY_PROJECT: identity
        }
      },
      {
        name: 'sync',
        args: ['run', 'start:sync:watch'],
        url: `http://127.0.0.1:${local_settings.sync_port}/health`,
        env: {
          PORT: String(local_settings.sync_port),
          LISTEN: '0.0.0.0',
          STORE: 'disk',
          SYNC_DIR: sync_dir(),
          PROJECT: identity,
          SIGN_IN_URL: sign_in_url,
          ORIGINS: origins(),
          ...vault_env()
        }
      },
      {
        name: 'halo',
        args: ['run', 'realness', '--', 'local', 'halo', 'up'],
        url: `http://127.0.0.1:${local_settings.api_port}/v1/health`,
        persistent: true
      },
      {
        name: 'proxy',
        args: [
          'run',
          'start:proxy',
          '--',
          '--record',
          out_path('proxy-traffic')
        ],
        url: `http://127.0.0.1:${local_settings.proxy_port}/health`,
        env: {
          PORT: String(local_settings.proxy_port),
          LISTEN: '127.0.0.1',
          STORE: 'disk',
          PROXY_DIR: out_path('proxy-data'),
          PINS_DIR: sync_dir(),
          IDENTITY_PROJECT: identity,
          SIGN_IN_URL: sign_in_url,
          OPENROUTER_API_KEY_FILE: secret_path('openrouter-key'),
          ORIGINS: origins(),
          ...NO_FREE_LIMIT,
          ...own_key(env)
        }
      },
      { name: 'workers', args: ['run', 'dev:frontend:workers'] },
      { name: 'link', args: ['run', 'realness', '--', 'link'] },
      ...(named
        ? [
            {
              name: 'redirect',
              args: ['run', 'start:redirect'],
              url: 'http://127.0.0.1:80/health',
              env: { PORT: '80', LISTEN: '0.0.0.0', HTTPS_ORIGIN: named }
            }
          ]
        : []),
      {
        name: 'gate',
        args: ['run', 'start:gate', '--', '--environment', 'local'],
        url: `http://127.0.0.1:${local_settings.gate_port}/health`,
        env: {
          PORT: String(local_settings.gate_port),
          IDENTITY_PROJECT: identity,
          SIGN_IN_URL: sign_in_url,
          PINS_DIR: sync_dir(),
          ORIGINS: origins(),
          GATE_HALO: `127.0.0.1:${local_settings.terminal_port}`,
          GATE_HALO_NAME: 'lima-fc-local',
          GATE_API_PORT: String(local_settings.api_port)
        }
      },
      {
        name: 'frontend',
        args: ['run', 'dev:frontend', '--', '--mode', 'dev-local'],
        url: probe_url
      }
    ].map(service => ({ command: 'npm', cwd: project, ...service }))
  }
}

/**
 * Readiness checks never start a server. Only refused connections mean it is absent.
 * @param {string} url
 * @returns {Promise<{ status: number | undefined, body: string, headers: import('node:http').IncomingHttpHeaders } | null>}
 */
export const local_request = url =>
  new Promise((resolve, reject) => {
    const secure = url.startsWith('https:')
    const options = {
      timeout: REQUEST_TIMEOUT_MS,
      agent: false,
      ...(secure && { rejectUnauthorized: false })
    }
    const get = secure ? https_get : http_get
    const request = get(url, options, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => {
        body += chunk
      })
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          body,
          headers: response.headers
        })
      )
      response.on('error', reject)
    })
    request.on('timeout', () =>
      request.destroy(
        Object.assign(new Error(`No response from ${url}`), {
          code: 'ETIMEDOUT'
        })
      )
    )
    request.on('error', error => {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ECONNREFUSED')
        resolve(null)
      else reject(error)
    })
  })

/** Match manual worker watchers by script and working directory, never by PID alone. */
const worker_pid = () => {
  const rows = exec_file_sync('ps', ['-axo', 'pid=,command='], {
    encoding: 'utf8'
  })
    .trim()
    .split('\n')
  for (const row of rows) {
    const [pid, ...words] = row.trim().split(/\s+/)
    if (
      !words.some(
        word =>
          word === 'scripts/watch-workers.js' ||
          word === path.join(frontend, 'scripts/watch-workers.js')
      )
    )
      continue
    const cwd = exec_file_sync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], {
      encoding: 'utf8'
    })
      .split('\n')
      .find(line => line.startsWith('n'))
      ?.slice(1)
    if (cwd === frontend) return Number(pid)
  }
  return null
}

/**
 * The pids listening on a url's port, one per line. lsof exits 1 when none do.
 * @param {string} url
 * @param {typeof exec_file_sync} [run]
 */
export const port_listeners = (url, run = exec_file_sync) => {
  const port = Number(new URL(url).port || HTTPS_PORT)
  try {
    return run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8'
    }).trim()
  } catch (error) {
    if (error.status === 1) return ''
    throw error
  }
}

/**
 * Whoever holds a port, as `pid (directory)`, so a refusal names the blocker.
 * @param {string} url
 */
const port_holder = url => {
  const [pid] = port_listeners(url).split('\n')
  if (!pid) return null
  const directory = exec_file_sync(
    'lsof',
    ['-a', '-p', pid, '-d', 'cwd', '-Fn'],
    {
      encoding: 'utf8'
    }
  )
    .split('\n')
    .find(line => line.startsWith('n'))
    ?.slice(1)
  return directory ? `${pid} (${directory})` : pid
}

/** The service run owns its sync: one another program started stops first. */
const STOP_FIRST = ['sync']

/**
 * Stop whoever holds a service's port, its process group with it, so the run
 * that started this one owns it and Ctrl-C reaches it.
 * @param {LocalService} service @param {typeof delay} pause
 */
export const stop_holder = async (service, pause = delay) => {
  const groups = [
    ...new Set(
      port_listeners(service.url)
        .split('\n')
        .filter(Boolean)
        .map(pid =>
          Number(
            exec_file_sync('ps', ['-o', 'pgid=', '-p', pid], {
              encoding: 'utf8'
            }).trim()
          )
        )
    )
  ]
  for (const group of groups) signal_group(group, 'SIGTERM')
  const deadline = Date.now() + STOP_TIMEOUT_MS
  while (port_holder(service.url) && Date.now() < deadline) await pause(POLL_MS)
  if (port_holder(service.url)) {
    for (const group of groups) signal_group(group, 'SIGKILL')
    await pause(POLL_MS)
  }
  const holder = port_holder(service.url)
  if (holder)
    throw new Error(`${service.name} port still held by ${holder}; stop it`)
}

export const probe_local = async service => {
  if (service.name === 'workers') {
    const pid = worker_pid()
    return { running: Boolean(pid), ready: Boolean(pid) }
  }
  if (service.name === 'link') {
    const alive = Boolean(service.pid) && !service.exited
    return { running: alive, ready: alive }
  }
  let reply
  try {
    reply = await local_request(service.url)
  } catch (error) {
    if (service.name === 'halo' && error.code === 'ETIMEDOUT')
      return { running: true, ready: false }
    throw error
  }
  if (!reply) return { running: false, ready: false }
  if (reply.status !== HTTP_OK) {
    const holder = port_holder(service.url)
    const port = new URL(service.url).port || String(HTTPS_PORT)
    throw new Error(
      holder
        ? `Port ${port} is taken by ${holder}, which answered ${reply.status}. Stop it, then run npm run local again.`
        : `${service.name} at ${service.url} answered ${reply.status}. Stop it, then run npm run local again.`
    )
  }
  if (service.name === 'halo') {
    const health = JSON.parse(reply.body)
    /** A halo on the other runtime or with old actor code is not reused: `halo up` replaces it. */
    mac_code ??= actor_code()
    const reusable = halo_current(health, mac_code)
    if (!reusable) return { running: false, ready: false }
    return { running: true, ready: Boolean(health.seed?.built) }
  }
  if (service.name === 'gate' && reply.body.trim() !== 'ok')
    throw new Error(
      `Port ${local_settings.gate_port} is occupied by another service`
    )
  if (service.name === 'frontend') {
    if (!reply.body.includes('/@vite/client'))
      throw new Error(`${service.url} is not the Vite development server`)
    if (reply.headers['x-vite-mode'] !== 'dev-local')
      throw new Error(
        'The frontend is already running with another gate. Stop that dev server, then run npm run local again.'
      )
  }
  return { running: true, ready: true }
}

/** Every process group a run launched, so a later stop can find what a dead run left. */
export const stack_pids_file = path.join(local_artifacts, 'stack.pids')

/** @param {import('node:child_process').ChildProcess} child @param {LocalService} service */
const remember_pid = async (child, service) => {
  if (!child.pid) return
  await append_file(
    stack_pids_file,
    `${child.pid}\t${service.command} ${service.args.join(' ')}\n`
  )
}

/** One pid row as `ps` sees it: the command and its parent, or nothing when gone. */
const process_row = pid => {
  const row = exec_file_sync(
    'ps',
    ['-o', 'ppid=,command=', '-p', String(pid)],
    {
      encoding: 'utf8'
    }
  ).trim()
  if (!row) return null
  const [ppid, ...words] = row.split(/\s+/)
  return { ppid: Number(ppid), command: words.join(' ') }
}

const group_alive = pid => {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    if (error.code === 'EPERM') return true
    return false
  }
}

/**
 * Stop every group a run launched and left behind. A run that dies hard never
 * reaches its cleanup, so its children are re-parented and keep the ports.
 * @param {{ file?: string, orphans_only?: boolean, pause?: typeof delay, alive?: (pid: number) => boolean }} [options]
 *   `orphans_only` leaves a stack another terminal is still running alone.
 * @returns {Promise<number[]>} the pids that were stopped
 */
export const sweep_leftovers = async ({
  file = stack_pids_file,
  orphans_only = true,
  pause = delay,
  alive = group_alive
} = {}) => {
  const rows = await read_file(file, 'utf8')
    .then(text => text.split('\n').filter(Boolean))
    .catch(() => [])
  const stopped = []
  const keep = []
  for (const row of rows) {
    const [pid_text, command = ''] = row.split('\t')
    const pid = Number(pid_text)
    if (!pid || !alive(pid)) continue
    const live = process_row(pid)
    if (!live || !live.command.startsWith(command)) continue
    if (orphans_only && live.ppid !== 1) {
      keep.push(row)
      continue
    }
    signal_group(pid, 'SIGTERM')
    stopped.push(pid)
  }
  const deadline = Date.now() + STOP_TIMEOUT_MS
  while (stopped.some(pid => alive(pid)) && Date.now() < deadline)
    await pause(POLL_MS)
  for (const pid of stopped) if (alive(pid)) signal_group(pid, 'SIGKILL')
  await write_file(file, keep.length ? `${keep.join('\n')}\n` : '').catch(
    () => {}
  )
  return stopped
}

const launch_local = async service => {
  await mkdir(local_artifacts, { recursive: true })
  const env = { ...process.env, ...service.env }
  if (
    service.name === 'gate' ||
    service.name === 'sync' ||
    service.name === 'proxy'
  ) {
    env.HALO_PASS_SECRET = (await read_file(secret_file, 'utf8')).trim()
    if (!env.HALO_PASS_SECRET)
      throw new Error('The local halo pass secret is empty')
  }
  if (service.name === 'proxy') {
    env.MODEL_PASS_SECRET = (await read_file(model_secret_file, 'utf8')).trim()
    if (!env.MODEL_PASS_SECRET)
      throw new Error('The local model pass secret is empty')
  }
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const log_file = path.join(local_artifacts, `${service.name}.log`)
  child.stdout.on('data', chunk => {
    void append_file(log_file, chunk, { mode: 0o600 })
  })
  child.stderr.on('data', chunk => {
    void append_file(log_file, chunk, { mode: 0o600 })
  })
  await remember_pid(child, service)
  child.on('error', error => {
    service.error = error.message
  })
  child.on('exit', (code, signal) => {
    service.exited = true
    service.code = code
    if (!service.stopping && (!service.persistent || code !== 0))
      service.error = `${service.name} exited (${signal ?? code}); see ${log_file}`
  })
  return child
}

/**
 * Signal a child's process group. macOS answers EPERM, not ESRCH, when the
 * group is gone but a zombie member is left, so both mean nothing to stop.
 */
export const signal_group = (pid, signal, kill = process.kill) => {
  try {
    kill(-pid, signal)
  } catch (error) {
    if (error.code !== 'ESRCH' && error.code !== 'EPERM') throw error
  }
}

const stop_local = async (child, service) => {
  service.stopping = true
  if (!child.pid) return
  const kill = signal => signal_group(child.pid, signal)
  kill('SIGTERM')
  const deadline = Date.now() + STOP_TIMEOUT_MS
  while (!service.exited && Date.now() < deadline) await delay(POLL_MS)
  kill('SIGKILL')
}

/**
 * One local service, as the stack tracks it.
 * @typedef {object} LocalService
 * @property {string} command
 * @property {string[]} args
 * @property {string} name
 * @property {string} url
 * @property {string} [state]
 * @property {number} [pid]
 * @property {boolean} [reused]
 * @property {boolean} [persistent]
 * @property {boolean} [exited]
 * @property {string} [error]
 */

/**
 * Startup and shutdown stay separate from the read-only terminal monitor.
 * @param {LocalService[]} services
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {(service: LocalService) => Promise<{ running: boolean, ready: boolean }>} [options.probe]
 * @param {(service: LocalService) => Promise<import('node:child_process').ChildProcess>} [options.launch]
 * @param {(child: import('node:child_process').ChildProcess, service: LocalService) => Promise<void>} [options.stop]
 * @param {typeof delay} [options.pause]
 * @param {() => number} [options.now]
 * @param {(service: LocalService) => void} [options.changed]
 * @param {(service: LocalService) => Promise<void>} [options.take_over]
 * @param {string[]} [options.later]
 */
export const start_local = async (
  services,
  {
    signal,
    probe = probe_local,
    launch = launch_local,
    stop = stop_local,
    pause = delay,
    now = Date.now,
    changed = () => {},
    take_over = service => stop_holder(service, pause),
    later = []
  } = {}
) => {
  const owned = []
  const cleanup = async () => {
    for (const { child, service } of owned.toReversed())
      await stop(child, service)
  }
  const wait_ready = async service => {
    const deadline =
      now() +
      (service.name === 'halo' ? HALO_START_TIMEOUT_MS : START_TIMEOUT_MS)
    while (!(await probe(service)).ready) {
      signal?.throwIfAborted()
      if (service.error) throw new Error(service.error)
      if (now() >= deadline)
        throw new Error(
          `${service.name} did not become ready; see ${local_artifacts}`
        )
      await pause(POLL_MS, null, { signal })
    }
    if (service.error) throw new Error(service.error)
    service.state = 'running'
    changed(service)
  }
  try {
    const initial = await Promise.all(services.map(service => probe(service)))
    for (const [index, service] of services.entries()) {
      signal?.throwIfAborted()
      const state = initial[index]
      service.state = state.ready ? 'running' : 'starting'
      service.reused = state.running
      changed(service)
      if (state.running && STOP_FIRST.includes(service.name)) {
        await take_over(service)
        service.reused = false
        service.state = 'starting'
        changed(service)
        state.running = false
        state.ready = false
      }
      if (!state.running) {
        const child = await launch(service)
        service.pid = child.pid
        if (!service.persistent) owned.push({ child, service })
        else owned.push({ child, service, bootstrap: true })
      }
      if (service.name === 'sync') await wait_ready(service)
    }
    const waits = services
      .filter(service => service.name !== 'sync')
      .map(service => ({ service, ready: wait_ready(service) }))
    const slow = waits.filter(wait => later.includes(wait.service.name))
    for (const wait of slow) wait.ready.catch(() => {})
    await Promise.all(
      waits.filter(wait => !slow.includes(wait)).map(wait => wait.ready)
    )
    const done = async () => {
      const transient = owned.filter(
        item => !item.bootstrap || !item.service.exited
      )
      for (const { child, service } of transient.toReversed())
        await stop(child, service)
    }
    done.later = Promise.all(slow.map(wait => wait.ready))
    return done
  } catch (error) {
    await cleanup()
    throw error
  }
}
