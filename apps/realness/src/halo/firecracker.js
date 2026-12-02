import {
  spawn as spawn_process,
  spawnSync as spawn_sync
} from 'node:child_process'
import {
  existsSync as exists_sync,
  openSync as open_sync,
  closeSync as close_sync,
  readdirSync as readdir_sync,
  readFileSync as read_file_sync,
  realpathSync as realpath_sync
} from 'node:fs'
import { request } from 'node:http'
import { resolve } from 'node:path'
import { FirecrackerError } from './errors.js'
import { HTTP } from '#root/lib/http.js'
import { MS_PER_SECOND } from '#root/lib/units.js'
/* eslint-disable no-await-in-loop -- polling waits between tries; drives attach in order */

const API_TIMEOUT_S = 30
/** A full snapshot writes all guest memory; 4 GiB on a standard disk took over 30s. */
const SNAPSHOT_TIMEOUT_S = 600
const WAIT_S = 10
const POLL_MS = 100

const BOOT_ARGS = 'keep_bootcon console=ttyS0 reboot=k panic=1'
const sleep = ms =>
  new Promise(done => {
    setTimeout(done, ms)
  })

export class Api {
  constructor(socket_path, timeout_seconds = API_TIMEOUT_S) {
    this.socket_path = socket_path
    this.timeout = timeout_seconds * MS_PER_SECOND
  }

  /**
   * @param {string} method
   * @param {string} path
   * @param {object} [body]
   * @param {number} [timeout] milliseconds, this call only
   */
  call(method, path, body, timeout = this.timeout) {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const where = `${method} ${path}`
    return new Promise((done, fail) => {
      const call = request(
        {
          socketPath: this.socket_path,
          method,
          path,
          headers: payload
            ? {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload)
              }
            : {},
          timeout
        },
        response => {
          const chunks = []
          response.on('data', chunk => chunks.push(chunk))
          response.on('end', () => {
            const raw = Buffer.concat(chunks).toString()
            const status = response.statusCode ?? HTTP.OK
            if (status >= HTTP.BAD_REQUEST)
              return fail(
                new FirecrackerError(`${where}: ${status} ${raw.trim()}`)
              )
            done(raw ? JSON.parse(raw) : {})
          })
        }
      )
      call.on('timeout', () => call.destroy(new Error('timed out')))
      call.on('error', error =>
        fail(new FirecrackerError(`${where}: ${error.message}`))
      )
      call.end(payload)
    })
  }

  /**
   * @param {string} path
   * @param {object} [body]
   * @param {number} [timeout] milliseconds, this call only
   */
  put = (path, body, timeout) => this.call('PUT', path, body, timeout)
  patch = (path, body) => this.call('PATCH', path, body)
}

/** The first line of `--version`; the exit banner after it would change every run. */
export const version = binary => {
  const result = spawn_sync(binary, ['--version'], { encoding: 'utf8' })
  const first = `${result.stdout ?? ''}`.trim().split('\n')[0]?.trim()
  return first || 'unknown'
}

/** Start Firecracker with `cwd` as its working directory; the cwd picks the disk (f5a). */
export const spawn = (binary, cwd, api_sock, log_path) => {
  const log = open_sync(log_path, 'a')
  try {
    return spawn_process(binary, ['--api-sock', api_sock], {
      cwd,
      stdio: ['ignore', log, log]
    })
  } finally {
    close_sync(log)
  }
}

export const wait_for_api_socket = async (path, seconds = WAIT_S) => {
  const deadline = Date.now() + seconds * MS_PER_SECOND
  while (Date.now() < deadline) {
    if (exists_sync(path)) return
    await sleep(50)
  }
  throw new FirecrackerError(`no api socket at ${path} after ${seconds}s`)
}

const real = path => {
  try {
    return realpath_sync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * The Firecracker that owns `api_sock`, or null. The command line is the
 * identity, not a recorded pid: after a halo reboot a reused pid is a stranger.
 */
/**
 * The pid holding `api_sock` open, or null when no process does.
 * @param {string} api_sock
 * @returns {number | null}
 */
export const pid_for_api_sock = api_sock => {
  const want = real(api_sock)
  for (const name of readdir_sync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    let args
    try {
      args = read_file_sync(`/proc/${name}/cmdline`)
        .toString()
        .split('\0')
        .filter(Boolean)
    } catch {
      continue
    }
    const flag = args.indexOf('--api-sock')
    if (flag !== -1 && real(args[flag + 1]) === want) return Number(name)
  }
  return null
}

/** Running, and not a zombie: a zombie holds nothing but is still named firecracker. */
export const alive = pid => {
  if (!pid) return false
  try {
    const stat = read_file_sync(`/proc/${pid}/stat`, 'utf8')
    if (stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[0] === 'Z')
      return false
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * SIGTERM, then SIGKILL. Node reaps its own children; an unreaped one would be
 * a zombie named firecracker that holds the idle guard awake forever.
 */
export const terminate = async (pid, seconds = WAIT_S) => {
  if (!alive(pid)) return
  try {
    process.kill(pid, 'SIGTERM')
  } catch {}
  const deadline = Date.now() + seconds * MS_PER_SECOND
  while (Date.now() < deadline && alive(pid)) await sleep(50)
  if (alive(pid)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
    await sleep(POLL_MS)
  }
}

/**
 * A fresh VM: the seed from the template disk, or an app. `read_only` maps
 * drive ids to extra disks attached read-only; an app has no `uds`, so no vsock.
 * @param {Api} api
 * @param {object} options
 * @param {string} options.kernel
 * @param {string} options.disk
 * @param {string} options.tap
 * @param {string} options.mac
 * @param {number} options.vcpus
 * @param {number} options.mib
 * @param {string} [options.uds]
 * @param {number} [options.cid]
 * @param {string} [options.huge_pages]
 * @param {Record<string, string>} [options.read_only]
 */
export const boot = async (
  api,
  { kernel, disk, tap, uds, mac, cid, vcpus, mib, huge_pages, read_only = {} }
) => {
  await api.put('/boot-source', {
    kernel_image_path: kernel,
    boot_args: BOOT_ARGS
  })
  await api.put('/drives/rootfs', {
    drive_id: 'rootfs',
    path_on_host: disk,
    is_root_device: true,
    is_read_only: false
  })
  for (const [id, path] of Object.entries(read_only))
    await api.put(`/drives/${id}`, {
      drive_id: id,
      path_on_host: path,
      is_root_device: false,
      is_read_only: true
    })

  await api.put('/machine-config', {
    vcpu_count: vcpus,
    mem_size_mib: mib,
    ...(huge_pages && { huge_pages })
  })
  await api.put('/network-interfaces/eth0', {
    iface_id: 'eth0',
    host_dev_name: tap,
    guest_mac: mac
  })
  if (uds) await api.put('/vsock', { guest_cid: cid, uds_path: uds })
  await api.put('/actions', { action_type: 'InstanceStart' })
}

export const pause = api => api.patch('/vm', { state: 'Paused' })

export const create_snapshot = (api, state, mem) =>
  api.put(
    '/snapshot/create',
    { snapshot_type: 'Full', snapshot_path: state, mem_file_path: mem },
    SNAPSHOT_TIMEOUT_S * MS_PER_SECOND
  )

/** Resume a snapshot, running on return. Actors pass a vsock; a Chrome VM has none (c1). */
export const load_snapshot = (api, state, mem, tap, uds) =>
  api.put('/snapshot/load', {
    snapshot_path: state,
    mem_backend: { backend_path: mem, backend_type: 'File' },
    network_overrides: [{ iface_id: 'eth0', host_dev_name: tap }],
    ...(uds && { vsock_override: { uds_path: uds } }),
    resume_vm: true
  })
