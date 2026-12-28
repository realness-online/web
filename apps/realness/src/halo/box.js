/**
 * BoxStore: local actors as runc containers on the halo's own kernel - one VM
 * layer down, same RouteStore contract as ActorStore. The Firecracker class is
 * untouched and stays the default; this is selected by --runtime box.
 *
 * A box boots the template rootfs read-only (overlay), with tmpfs /run and a
 * writable /realness. The guest agents and their JSON channel are identical to
 * Firecracker's, so `vsock` works over a plain unix socket. Idle tiers: memory
 * keeps the box alive, disk destroys it - work lives in the harness and sync,
 * so a disk-tier box loses only process state, like a Firecracker cold boot.
 */
import {
  existsSync as exists_sync,
  mkdirSync as mkdir_sync,
  readFileSync as read_file_sync,
  readdirSync as readdir_sync,
  renameSync as rename_sync,
  rmSync as rm_sync,
  statSync as stat_sync,
  statfsSync as statfs_sync,
  writeFileSync as write_file_sync,
  copyFileSync as copy_file_sync,
  chmodSync as chmod_sync,
  chownSync as chown_sync,
  closeSync as close_sync,
  openSync as open_sync
} from 'node:fs'
import { fileURLToPath as file_url_to_path } from 'node:url'
import {
  execFile as exec_file,
  spawn,
  spawnSync as spawn_sync
} from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  randomBytes as random_bytes,
  randomUUID as random_uuid,
  createHash as create_hash
} from 'node:crypto'
import { dirname, join, relative } from 'node:path'
import { BadRequest, HaloError, NotFound } from './errors.js'
import * as vsock from './vsock.js'
import { wait_for_door } from './door.js'
import { next_step } from './lifecycle.js'
import { sessions_busy } from './sessions-busy.js'
import { logger } from './log.js'
import { Store, now_iso } from './store.js'
import { alive } from './firecracker.js'
import { create_startup_trace } from '#root/src/harness/startup.js'
import { local_person_file } from '#root/src/harness/settings.js'
import { issue_recovery_pass } from '#root/src/sign-on/node/recovery-pass.js'
import { halo_pass_secret } from '#root/src/sign-on/node/halo-secret.js'
import { hostname } from 'node:os'
import {
  ACTOR_MIB,
  Mutex,
  PTY_PORT,
  check_command
} from '#root/src/halo/actors.js'
import { halo_packages } from '#root/src/settings/layout.js'
import { ID_BYTES, MIB, MS_PER_DAY, MS_PER_SECOND } from '#root/lib/units.js'
import {
  halo_code,
  read_code_stamp,
  same_code,
  shipped_actor_code,
  stale_code
} from '#root/lib/code-stamp.js'
import { ACTOR } from '#root/lib/actor-states.js'
/* eslint-disable no-await-in-loop -- lifecycle steps run in order, as in actors.js; the Pi poll waits each turn */

const LOG = logger('box')
const RECOVER_SECONDS = 300
/** The app source the box mounts at /usr/local/lib/realness (live checkout in local mode). */
const REALNESS_LIB = '/mnt/fc'
/** hs-f2: the GCE instance name sync fences by; omitted when the name is not one. */
const halo_claim = () => {
  const name = hostname().split('.')[0].toLowerCase()
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name) ? { halo: name } : {}
}
const ACTOR_INIT = '/usr/local/bin/realness-actor-init'
const HANDSOVER = '/realness/.handover/log.json'
const ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/
/** Leased Chrome copies, and the chain their pairs are allowed in. */
const POOL_IFACE = 'brc+'
const LEASE_CHAIN = 'REALNESS-LEASE'
const TRACES = 'traces'
const PUBLISHED = 'published'
const VERSIONS = 'published-versions'
const EXPORTS = 'exports'
const ARTIFACT_PATHS = ['realness']
/** Per-box cgroup limits: one runaway box cannot starve the others. */
export const BOX_MIB = ACTOR_MIB
export const BOX_CPUS = 2
const BOX_PIDS = 1024
const CPU_PERIOD = 100_000
/** Root in a box is uid 100000 on the VM: it owns nothing outside the box. */
const USERNS_BASE = 100_000
const USERNS_SIZE = 65_536
const USERNS_MAP = [{ containerID: 0, hostID: USERNS_BASE, size: USERNS_SIZE }]
/** A bind the box writes keeps the VM's uids on disk; idmap shows them shifted. */
const IDMAP = { uidMappings: USERNS_MAP, gidMappings: USERNS_MAP }
const NON_ACTOR_DIRS = new Set([
  'seed',
  'apps',
  TRACES,
  PUBLISHED,
  VERSIONS,
  EXPORTS
])
const run = promisify(exec_file)
const sh = (argv, options = {}) =>
  spawn_sync(argv[0], argv.slice(1), { encoding: 'utf8', ...options })
const BOOT_TIMEOUT_S = 60
const API_TIMEOUT_S = 30
/** The resolvers a box asks, as `realness-net-up` gives a microVM. */
const RESOLVER =
  'nameserver 1.1.1.1\nnameserver 8.8.8.8\noptions single-request-reopen\n'

/** A box has no `realness-net-up`; its resolver is written before it boots. */
export const write_resolver = etc =>
  write_file_sync(join(etc, 'resolv.conf'), RESOLVER)

/**
 * The box's harness names its owner, so scout runs mint the owner's itemids.
 * A person file the owner wrote is kept.
 * @param {string} realness the box's /realness on the VM
 * @param {string} owner a phone like +14155551234
 */
/** Program code the image owns; every start replaces the box's copy. */
const PROGRAM = [
  '.pi/bin',
  '.pi/skills',
  '.pi/prompts',
  '.pi/patches',
  '.pi/extensions',
  '.pi/examples',
  '.pi/editors',
  '.pi/agent/themes',
  '.pi/agent/APPEND_SYSTEM.md',
  'themes'
]

/** @param {string} path */
const bytes_of = path => (exists_sync(path) ? read_file_sync(path) : null)

/** @param {string} from @param {string} to */
const replace = async (from, to) => {
  rm_sync(to, { recursive: true, force: true })
  mkdir_sync(dirname(to), { recursive: true })
  await run('cp', ['-a', from, to])
}

/**
 * The actor's harness is an overlay: the image holds the program, and its
 * upper folder holds only the files the actor adds or changes.
 * @param {string} dir the actor's folder
 * @param {string} base the mounted image
 */
export const realness_overlay = (dir, base) => {
  const upper = join(dir, 'realness')
  const work = join(dir, 'realness-work')
  const view = join(dir, 'realness-view')
  return {
    upper,
    work,
    view,
    options: `lowerdir=${join(base, 'realness')},upperdir=${upper},workdir=${work}`
  }
}

/**
 * Replace an upper harness whose code stamp is old, and packages whose lock
 * file changed.
 * @param {string} seed the template's harness folder
 * @param {string} realness the box's harness folder
 */
export const refresh_program = async (seed, realness) => {
  const stamp = read_code_stamp(join(seed, '.code-stamp'))
  if (same_code(stamp, read_code_stamp(join(realness, '.code-stamp')))) return
  for (const [folder, lock] of halo_packages) {
    const from = join(seed, folder)
    if (!exists_sync(from)) continue
    const fresh = bytes_of(join(seed, lock))
    const held = bytes_of(join(realness, lock))
    if (exists_sync(join(realness, folder)) && held && fresh?.equals(held))
      continue
    await replace(from, join(realness, folder))
    if (fresh) await replace(join(seed, lock), join(realness, lock))
  }
  for (const path of PROGRAM)
    if (exists_sync(join(seed, path)))
      await replace(join(seed, path), join(realness, path))
  if (stamp)
    await replace(join(seed, '.code-stamp'), join(realness, '.code-stamp'))
}

/** Scratch older than this leaves a parked box. */
const ARTIFACTS_KEEP_DAYS = 30
const ARTIFACTS_KEEP_MS = ARTIFACTS_KEEP_DAYS * MS_PER_DAY
const CACHES = ['.npm', '.cache']

/**
 * A parked box drops what it can rebuild: package caches, and artifacts
 * nobody touched in 30 days. The vault, sessions, and harness stay.
 * @param {string} realness the box's harness folder
 * @param {number} [now]
 */
export const shed_caches = (realness, now = Date.now()) => {
  for (const name of CACHES)
    rm_sync(join(realness, name), { recursive: true, force: true })
  const artifacts = join(realness, 'artifacts')
  if (!exists_sync(artifacts)) return
  for (const entry of readdir_sync(artifacts)) {
    const path = join(artifacts, entry)
    if (now - stat_sync(path).mtimeMs > ARTIFACTS_KEEP_MS)
      rm_sync(path, { recursive: true, force: true })
  }
}

export const write_owner_person = (realness, owner) => {
  const file = join(realness, local_person_file)
  if (exists_sync(file)) return
  const { uid, gid } = stat_sync(realness)
  mkdir_sync(join(realness, '.pi'), { recursive: true })
  write_file_sync(
    file,
    `<a itemprop="telephone" href="tel:${owner}">${owner}</a>\n`
  )
  chown_sync(file, uid, gid)
}

/** Boxes take 172.16.<n>.0/30 for n in 1..254, as Firecracker TAPs do. */
const LAST_SUBNET = 254
/** rwxr-xr-x: the box's own user reads and runs what the halo lays down. */
const EVERYONE_READS = 0o755
/** How much of a failed command's output a log or error keeps. */
const OUTPUT_TAIL = 200

const mint_id = () => `a-${random_bytes(ID_BYTES).toString('hex')}`
const MINTED = /^a-[0-9a-f]{12}$/
const write_json = (path, value) =>
  write_file_sync(path, `${JSON.stringify(value, null, 2)}\n`)

/**
 * Guest scripts a box takes from this checkout rather than the template: the
 * door clients, which fall back to the /run/realness/door.sock relay a box
 * needs without vsock, and the terminal, so its sessions match this halo.
 */
const GUEST = file_url_to_path(
  new URL('../../server/halo/guest/', import.meta.url)
)
const GUEST_COPIES = [
  'realness-actor-init',
  'realness-agent.js',
  'realness-chat.js',
  'realness-chrome.js',
  'realness-cookies.js',
  'realness-door.js',
  'realness-loop.js',
  'realness-loop-run.js',
  'realness-model-pass.js',
  'realness-models.js',
  'realness-publish.js',
  'realness-pty.js',
  'realness-read.js',
  'realness-responder.js',
  'realness-scout.js',
  'realness-scouts',
  'realness-site.js'
]

const MODULES = new Set([
  'realness-cookies.js',
  'realness-door.js',
  'realness-scout.js'
])

/**
 * The name a guest script runs under, the same as the template installs it:
 * executables drop `.js`; the modules keep it because Node imports them.
 * @param {string} name
 */
export const installed_name = name =>
  MODULES.has(name) ? name : name.replace(/\.js$/, '')

/** `pi` once it holds across two checks, `starting` while its launcher runs. */
export const PI_STATE =
  'pgrep -x pi >/dev/null && sleep 0.1 && pgrep -x pi >/dev/null && echo pi && exit 0; ' +
  "pgrep -f '(/usr/local/bin/realness|/realness/bin/pi)( |$)' >/dev/null && echo starting || echo none"
const OPENER_RETRY_MS = 2000
const PI_POLL_MS = 200

/**
 * The box's /sys. sysfs cannot be mounted fresh from a user namespace that
 * does not own the netns; a read-only bind of the VM's shows the same.
 * @param {boolean} userns
 */
const sys_mount = userns =>
  userns
    ? {
        destination: '/sys',
        type: 'none',
        source: '/sys',
        options: ['rbind', 'nosuid', 'noexec', 'nodev', 'ro']
      }
    : {
        destination: '/sys',
        type: 'sysfs',
        source: 'sysfs',
        options: ['nosuid', 'noexec', 'nodev', 'ro']
      }

const sha256_file = path =>
  create_hash('sha256').update(read_file_sync(path)).digest('hex')

const list_files = root =>
  readdir_sync(root, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))

/** The halo answers the same record fields for a box as for a Firecracker actor. */
const PUBLIC_FIELDS = [
  'id',
  'state',
  'created',
  'tap',
  'pid',
  'hostname',
  'machine_id',
  'boot_id',
  'dir',
  'owner',
  'paths',
  'last_activity',
  'synced_at'
]

/**
 * A box record: the fields a Firecracker actor has, plus the box's own host
 * veth and harness folder. `Object.assign` fills them; the declarations are for
 * the type checker and the reader.
 * @typedef {import('./actors.js').ActorFields & { host_veth?: string, realness?: string }} BoxActorFields
 */

class Actor {
  /** @type {string} */ id
  /** @type {import('./actors.js').StartupTrace | null | undefined} */ startup
  /** @type {string} */ state
  /** @type {string} */ created
  /** @type {number} */ pid
  /** @type {string} */ hostname
  /** @type {string} */ machine_id
  /** @type {string} */ dir
  /** @type {string | null} */ owner
  /** @type {string[] | null} */
  paths
  /**
   * Boxes have no TAP; they reach the world through `host_veth`. A chrome
   * lease needs a TAP, so boxes do not get one yet.
   * @type {undefined}
   */
  tap
  /** @type {string} */ last_activity
  /** @type {string} */ synced_at
  /** @type {{ halo?: string | null, image?: string | null } | undefined} */ code
  /** @type {string} */ vsock_path
  /** @type {string} */ pty_path
  /** @type {string | undefined} veth on the halo side of the box's netns */ host_veth
  /** @type {string} the actor's harness folder */ realness

  /** @param {Partial<BoxActorFields>} fields */
  constructor(fields) {
    Object.assign(this, { pid: 0, synced_at: '' }, fields)
  }
  /** Everything the store keeps in actor.json. */
  stored() {
    const rest = { ...this }
    delete rest.startup
    return rest
  }
  /** What the API answers. */
  toJSON() {
    return Object.fromEntries(
      PUBLIC_FIELDS.map(key => [
        key,
        key === 'tap' ? (this.host_veth ?? '') : (this[key] ?? null)
      ])
    )
  }
}

/**
 * The box runs as a privileged, namespaced container: its own pid/uts/network
 * and mount namespaces contain what capabilities can reach. actor-init sets
 * the clock, network, and hostname; the pty drops uid to user `realness`.
 */
const CAPS = [
  'CAP_AUDIT_WRITE',
  'CAP_KILL',
  'CAP_NET_BIND_SERVICE',
  'CAP_SETUID',
  'CAP_SETGID',
  'CAP_CHOWN',
  'CAP_FOWNER',
  'CAP_DAC_OVERRIDE',
  'CAP_MKNOD',
  'CAP_SETPCAP',
  'CAP_NET_RAW',
  'CAP_NET_ADMIN',
  'CAP_SYS_TIME',
  'CAP_SYS_ADMIN',
  'CAP_SYS_PTRACE',
  'CAP_SYS_CHROOT',
  'CAP_SYS_RESOURCE',
  'CAP_SYS_NICE',
  'CAP_SETFCAP',
  'CAP_IPC_LOCK',
  'CAP_SYSLOG',
  'CAP_SYS_TTY_CONFIG',
  'CAP_DAC_READ_SEARCH',
  'CAP_FSETID',
  'CAP_LEASE',
  'CAP_WAKE_ALARM',
  'CAP_BLOCK_SUSPEND'
]

/**
 * p2: the org folders beside the vault, at `orgs/+name/`, appear in the
 * owner's box at `/realness/orgs/`, so chat reads and edits shared plans.
 * @param {{ host_vault: { owner: string, path: string } | null, owner?: string }} where
 */
export const org_mounts = ({ host_vault, owner }) => {
  if (!host_vault || owner !== host_vault.owner) return []
  const orgs = join(dirname(host_vault.path), 'orgs')
  if (!exists_sync(orgs)) return []
  return [
    {
      destination: '/realness/orgs',
      type: 'none',
      source: orgs,
      options: ['rbind', 'rw']
    }
  ]
}

/**
 * The product, read-only, at its install path and where the harness's
 * `realness` package link points, so extensions resolve `realness/...`.
 * @param {string} [lib]
 */
export const product_mounts = (lib = REALNESS_LIB) =>
  ['/usr/local/lib/realness', '/realness/apps/realness'].map(destination => ({
    destination,
    type: 'none',
    source: lib,
    options: ['bind', 'ro']
  }))

/** The parts of the Mac's pi folder a dev box runs live. */
const LIVE_PI = ['skills', 'prompts', 'extensions', 'bin']

/**
 * The Mac's skills and tools in the owner's dev box, read-only over the
 * image's copy, from the `pi` folder beside the host vault. Sessions and
 * memory stay the box's own.
 * @param {{ host_vault: { owner: string, path: string } | null, owner?: string }} where
 */
export const pi_mounts = ({ host_vault, owner }) => {
  if (!host_vault || owner !== host_vault.owner) return []
  const pi = join(dirname(host_vault.path), 'pi')
  return LIVE_PI.filter(part => exists_sync(join(pi, part))).map(part => ({
    destination: `/realness/.pi/${part}`,
    type: 'none',
    source: join(pi, part),
    options: ['rbind', 'ro']
  }))
}

/**
 * Host folders the owner box mounts live. Recovery never pulls over them: they
 * are the main copy, and the live program mount is read-only.
 * @param {{ host_vault: { owner: string, path: string } | null, owner?: string }} where
 */
export const host_keep_local = ({ host_vault, owner }) => {
  if (!host_vault || owner !== host_vault.owner) return []
  const mounts = [
    ...org_mounts({ host_vault, owner }),
    ...pi_mounts({ host_vault, owner })
  ]
  return [
    ...(exists_sync(host_vault.path) ? ['vault'] : []),
    ...mounts.map(mount => relative('/realness', mount.destination))
  ]
}

/**
 * k1: the shared model disk, read-only at `/models`, so no box downloads a model.
 * @param {string | null | undefined} path
 */
export const models_mounts = path =>
  path && exists_sync(path)
    ? [
        {
          destination: '/models',
          type: 'none',
          source: path,
          options: ['bind', 'ro']
        }
      ]
    : []

/**
 * @typedef {object} BoxStoreOptions
 * @property {string} volume where actor folders live
 * @property {string} template the root filesystem every box starts from
 * @property {string} [runc] runc binary
 * @property {string | null} [sync_url]
 * @property {number} [vsock_port]
 * @property {number} [boot_timeout] seconds
 * @property {number} [api_timeout] seconds
 * @property {string | null} [models] the shared model disk, mounted read-only at /models
 * @property {{ owner: string, path: string } | null} [host_vault] the owner's own vault, mounted into their box, with the `orgs` folder beside it
 * @property {boolean} [userns] run the box in its own user namespace
 * @property {number} [mib] memory limit
 * @property {number} [cpus] cpu limit
 * @property {number} [pids] process limit
 * @property {() => string | null} [actor_code] the actor label the image must hold
 */

export class BoxStore extends Store {
  runtime = 'box'
  /**
   * Publishes sites through sync; main.js sets it when sync is configured.
   * @type {import('./actors.js').ActorStore['sync_sites']}
   */
  sync_sites = null

  /** @param {BoxStoreOptions} options */
  constructor(options) {
    super()
    this.volume = options.volume
    this.template = options.template
    this.runc_bin = options.runc ?? 'runc'
    this.sync_url = options.sync_url ?? null
    this.vsock_port = options.vsock_port ?? vsock.VSOCK_PORT
    this.boot_timeout = options.boot_timeout ?? BOOT_TIMEOUT_S
    this.api_timeout = options.api_timeout ?? API_TIMEOUT_S
    this.host_vault = options.host_vault ?? null
    this.models = options.models ?? null
    this.userns = options.userns ?? true
    this.mib = options.mib ?? BOX_MIB
    this.cpus = options.cpus ?? BOX_CPUS
    this.pids = options.pids ?? BOX_PIDS
    this.actor_code = options.actor_code ?? (() => shipped_actor_code())
    this.traces_dir = join(this.volume, TRACES)
    this.published_dir = join(this.volume, PUBLISHED)
    this.versions_dir = join(this.volume, VERSIONS)
    this.exports_dir = join(this.volume, EXPORTS)
    this.lock = new Mutex()
    this.publishing = new Mutex()
    /** Ids whose create is still running; create does not hold the lock. */
    this.creating = new Set()
    this.closed = false
  }

  box_dir(id) {
    return join(this.volume, id, 'box')
  }

  /* node:coverage disable */
  /** The actor's address: 172.16.<n>.2/30, gateway .1 on the host veth. */
  #address(index) {
    return {
      guest: `172.16.${index}.2`,
      prefix: 30,
      gateway: `172.16.${index}.1`
    }
  }

  /**
   * Create the box's netns and veth pair; the guest end goes into the netns.
   * The halo addresses the guest end itself: the netns belongs to the VM's
   * root, which root in a user namespace cannot reach, so actor-init finds the
   * network already set.
   */
  #network(record, index) {
    const ns = `box-${record.id}`
    const host = `veth-${record.id.slice(2, 8)}`
    const guest = `veth-${record.id.slice(2, 8)}g`
    const addr = this.#address(index)
    sh(['ip', 'netns', 'add', ns])
    sh(['ip', 'link', 'add', host, 'type', 'veth', 'peer', 'name', guest])
    sh(['ip', 'link', 'set', guest, 'netns', ns])
    sh(['ip', 'addr', 'add', `${addr.gateway}/30`, 'dev', host])
    sh(['ip', 'link', 'set', host, 'up'])
    sh(['ip', 'netns', 'exec', ns, 'ip', 'link', 'set', 'lo', 'up'])
    const inside = ['ip', 'netns', 'exec', ns, 'ip']
    sh([...inside, 'addr', 'add', `${addr.guest}/${addr.prefix}`, 'dev', guest])
    sh([...inside, 'link', 'set', guest, 'up'])
    sh([...inside, 'route', 'replace', 'default', 'via', addr.gateway])
    sh(['sysctl', '-q', '-w', 'net.ipv4.ip_forward=1'])
    const blocked = [
      '10.0.0.0/8',
      '100.64.0.0/10',
      '127.0.0.0/8',
      '169.254.0.0/16',
      '172.16.0.0/12',
      '192.168.0.0/16',
      '198.18.0.0/15',
      '224.0.0.0/4',
      '240.0.0.0/4'
    ]
    for (const range of blocked)
      this.#add_iptables(
        ['-C', 'FORWARD', '-i', host, '-d', range, '-j', 'DROP'],
        ['-A', 'FORWARD', '-i', host, '-d', range, '-j', 'DROP']
      )
    this.#add_iptables(
      ['-C', 'FORWARD', '-i', host, '-o', POOL_IFACE, '-j', LEASE_CHAIN],
      ['-I', 'FORWARD', '1', '-i', host, '-o', POOL_IFACE, '-j', LEASE_CHAIN]
    )
    this.#add_iptables(
      ['-C', 'FORWARD', '-i', host, '-j', 'ACCEPT'],
      ['-A', 'FORWARD', '-i', host, '-j', 'ACCEPT']
    )
    this.#add_iptables(
      [
        '-C',
        'FORWARD',
        '-o',
        host,
        '-m',
        'conntrack',
        '--ctstate',
        'ESTABLISHED,RELATED',
        '-j',
        'ACCEPT'
      ],
      [
        '-A',
        'FORWARD',
        '-o',
        host,
        '-m',
        'conntrack',
        '--ctstate',
        'ESTABLISHED,RELATED',
        '-j',
        'ACCEPT'
      ]
    )
    this.#add_iptables(
      ['-C', 'FORWARD', '-o', host, '-j', 'DROP'],
      ['-A', 'FORWARD', '-o', host, '-j', 'DROP']
    )
    this.#add_iptables(
      [
        '-t',
        'nat',
        '-C',
        'POSTROUTING',
        '-s',
        `${addr.guest}/30`,
        '-j',
        'MASQUERADE'
      ],
      [
        '-t',
        'nat',
        '-A',
        'POSTROUTING',
        '-s',
        `${addr.guest}/30`,
        '-j',
        'MASQUERADE'
      ]
    )
    record.netns = ns
    record.host_veth = host
    record.address = addr
    return `/var/run/netns/${ns}`
  }

  #network_down(record) {
    if (record.netns) sh(['ip', 'netns', 'del', record.netns])
    if (record.host_veth) sh(['ip', 'link', 'del', record.host_veth])
  }

  /** Add an iptables rule if its check (-C) form is absent. */
  #add_iptables(check_argv, add_argv) {
    const present =
      sh(['iptables', ...check_argv], { check: false, stdio: 'ignore' })
        .status === 0
    if (!present) sh(['iptables', ...add_argv])
  }

  /**
   * Lowest free 172.16 index, 1..254. Mirrors the Firecracker tap scheme and
   * must avoid indexes the host already owns (live taps and other boxes), or
   * two interfaces claim the same gateway and replies blackhole.
   */
  #free_index() {
    const shown = sh(['ip', '-o', '-4', 'addr', 'show'], {
      check: false,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const used = new Set()
    for (const match of (shown.stdout ?? '').matchAll(
      /inet (\d+\.\d+\.(\d+)\.1)\/30/g
    ))
      if (match[1].startsWith('172.16.')) used.add(Number(match[2]))
    for (let i = 1; i <= LAST_SUBNET; i++) if (!used.has(i)) return i
    throw new HaloError('no free box network index')
  }

  /**
   * `runc create` hands its stdio to the container, so a pipe would stay open
   * as long as the box runs; the box's output goes to its own log instead.
   */
  async #runc_create(record) {
    const log = open_sync(join(record.dir, 'box.log'), 'a')
    try {
      const child = spawn(
        this.runc_bin,
        ['create', '--bundle', record.dir, record.id],
        { stdio: ['ignore', log, log] }
      )
      const [code] = await once(child, 'exit')
      if (code !== 0) {
        const said = read_file_sync(join(record.dir, 'box.log'), 'utf8')
          .trim()
          .split('\n')
          .at(-1)
        throw new HaloError(
          `runc create ${record.id} exited ${code}: ${said ?? ''}`
        )
      }
    } finally {
      close_sync(log)
    }
  }

  runc(id, args) {
    return run(this.runc_bin, [...args, id], {
      timeout: this.api_timeout * MS_PER_SECOND
    })
  }

  /** A writable bind; in a user namespace it is idmapped to the box's root. */
  #bind_rw(record) {
    return record.userns
      ? { options: ['bind', 'rw', 'idmap'], ...IDMAP }
      : { options: ['bind', 'rw'] }
  }

  /** The box's init pid on the VM, or 0 when runc cannot say. */
  async #runc_pid(id) {
    try {
      const { stdout } = await this.runc(id, ['state'])
      return JSON.parse(stdout).pid ?? 0
    } catch {
      return 0
    }
  }

  /** Overlay root over the read-only template; writable /realness and /run. */
  async #prepare(record, index) {
    const dir = join(this.volume, record.id)
    const base = join(dir, 'base')
    const box = this.box_dir(record.id)
    const overlay = realness_overlay(dir, base)
    const realness = overlay.upper
    const etc = join(dir, 'etc')
    for (const d of [
      base,
      join(dir, 'root'),
      box,
      realness,
      overlay.work,
      overlay.view,
      etc,
      join(dir, 'upper'),
      join(dir, 'work')
    ])
      mkdir_sync(d, { recursive: true })
    /**
     * A host vault is virtiofs, which cannot be idmapped: the owner's own box
     * that mounts it keeps the VM's uids. Every other box gets a user namespace.
     */
    const userns = this.userns && !this.#vault_mounts(record).length
    record.userns = userns
    const loop = record.userns ? join(dir, 'base-raw') : base
    mkdir_sync(loop, { recursive: true })
    await run('mount', ['-o', 'loop,ro', this.template, loop])
    if (record.userns) {
      /** The template's root files show as the box's root, uid 100000 on the VM. */
      const idmap = `X-mount.idmap=b:0:${USERNS_BASE}:${USERNS_SIZE}`
      await run('mount', ['--bind', '-o', idmap, loop, base])
      await run('chown', [
        `${USERNS_BASE}:${USERNS_BASE}`,
        join(dir, 'upper'),
        join(dir, 'work'),
        overlay.work
      ])
      const owners = stat_sync(join(base, 'realness'))
      await run('chown', [`${owners.uid}:${owners.gid}`, realness])
    }
    const seed = join(loop, 'realness')
    if (exists_sync(join(realness, '.code-stamp')))
      await refresh_program(seed, realness)
    record.code = {
      halo: halo_code(),
      image: read_code_stamp(join(loop, 'etc', 'realness-code'))
    }
    if (!exists_sync(join(etc, 'hostname')))
      await run('cp', ['-a', `${loop}/etc/.`, etc])
    write_resolver(etc)
    const pi_dir = join(realness, '.pi')
    const fresh_pi =
      exists_sync(join(base, 'realness', '.pi')) && !exists_sync(pi_dir)
    if (record.owner) write_owner_person(realness, record.owner)
    if (fresh_pi && exists_sync(pi_dir)) {
      const owner = stat_sync(join(base, 'realness', '.pi'))
      await run('chown', ['-R', `${owner.uid}:${owner.gid}`, pi_dir])
    }
    await this.#owner_uid(record, etc, realness)

    await run('mount', [
      '-t',
      'overlay',
      'overlay',
      '-o',
      `lowerdir=${base},upperdir=${join(dir, 'upper')},workdir=${join(dir, 'work')}`,
      join(dir, 'root')
    ])
    await run('mount', [
      '-t',
      'overlay',
      'overlay',
      '-o',
      overlay.options,
      overlay.view
    ])
    record.dir = dir
    record.root = join(dir, 'root')
    record.realness = realness
    record.vsock_path = join(box, 'agent.sock')
    for (const name of GUEST_COPIES) {
      const target = join(
        record.root,
        'usr',
        'local',
        'bin',
        installed_name(name)
      )
      copy_file_sync(join(GUEST, name), target)
      chmod_sync(target, EVERYONE_READS)
      if (record.userns) chown_sync(target, USERNS_BASE, USERNS_BASE)
    }
    const bashrc = join(record.root, 'usr', 'local', 'share', 'realness-bashrc')
    copy_file_sync(join(GUEST, 'realness-bashrc'), bashrc)
    chmod_sync(bashrc, EVERYONE_READS)
    if (record.userns) chown_sync(bashrc, USERNS_BASE, USERNS_BASE)
    const netns_path = this.#network(record, index)
    this.#write_config(record, netns_path)
  }

  /**
   * On the host vault, files belong to the machine's own user. The owner's
   * `realness` user takes that uid, so Pi writes notes the owner can edit.
   */
  async #owner_uid(record, etc, realness) {
    const vault = this.host_vault
    if (!vault || !this.#vault_mounts(record).length) return
    const { uid } = stat_sync(vault.path)
    const passwd = join(etc, 'passwd')
    const lines = read_file_sync(passwd, 'utf8').split('\n')
    const changed = lines.map(line => {
      const fields = line.split(':')
      if (fields[0] !== 'realness' || fields[2] === String(uid)) return line
      fields[2] = String(uid)
      return fields.join(':')
    })
    if (changed.join('\n') !== lines.join('\n'))
      write_file_sync(passwd, changed.join('\n'))
    if (stat_sync(realness).uid !== uid)
      await run('chown', ['-R', String(uid), realness])
  }

  /**
   * The owner's box works on this machine's vault itself, not a synced copy;
   * its Sessions is the vault's `Sessions/actor`, so the box's sessions reach
   * this machine as a GCP actor's arrive by sync, and this machine's stay unseen.
   */
  #vault_mounts(record) {
    const vault = this.host_vault
    if (!vault || record.owner !== vault.owner || !exists_sync(vault.path))
      return []
    const sessions = join(vault.path, 'Sessions', 'actor')
    if (exists_sync(join(vault.path, 'Sessions'))) {
      mkdir_sync(sessions, { recursive: true })
      const { uid, gid } = stat_sync(vault.path)
      chown_sync(sessions, uid, gid)
    }
    return [
      {
        destination: '/realness/vault',
        type: 'none',
        source: vault.path,
        options: ['rbind', 'rw']
      },
      ...(exists_sync(join(vault.path, 'Sessions'))
        ? [
            {
              destination: '/realness/vault/Sessions',
              type: 'none',
              source: sessions,
              options: ['rbind', 'rw']
            }
          ]
        : [])
    ]
  }

  /** The owner's box works on this machine's vault itself, not a synced copy. */
  #org_mounts(record) {
    return org_mounts({ host_vault: this.host_vault, owner: record.owner })
  }

  #write_config(record, netns_path) {
    const box = this.box_dir(record.id)
    const config = {
      ociVersion: '1.0.2',
      process: {
        terminal: false,
        user: { uid: 0, gid: 0 },
        args: [
          '/bin/bash',
          '-lc',
          'rm -f /box/agent.sock /box/pty.sock /box/chat.sock /box/sock-52 /box/sock-53 /box/sock-55; ' +
            'mkdir -p /run/realness && chown realness:realness /run/realness && chmod 755 /run/realness; ' +
            'socat UNIX-LISTEN:/run/realness/door.sock,fork,reuseaddr,mode=666 UNIX-CONNECT:/box/sock-52_54 & ' +
            'socat UNIX-LISTEN:/box/agent.sock,fork,reuseaddr EXEC:/usr/local/bin/realness-agent & ' +
            'socat UNIX-LISTEN:/box/pty.sock,fork,reuseaddr EXEC:/usr/local/bin/realness-pty & ' +
            'socat UNIX-LISTEN:/box/chat.sock,fork,reuseaddr EXEC:/usr/local/bin/realness-chat & ' +
            '/usr/local/bin/realness-responder & ' +
            'trap "kill %1 %2 %3 %4 %5" TERM INT; wait'
        ],
        env: [
          'PATH=/usr/local/bin:/usr/bin:/bin',
          'HOME=/root',
          'TERM=xterm',
          'USER=root'
        ],
        cwd: '/',
        capabilities: Object.fromEntries(
          ['bounding', 'effective', 'permitted', 'inheritable', 'ambient'].map(
            k => [k, CAPS]
          )
        ),
        noNewPrivileges: false
      },
      root: { path: record.root, readonly: true },
      hostname: `box-${record.id}`,
      mounts: [
        { destination: '/proc', type: 'proc', source: 'proc' },
        {
          destination: '/dev',
          type: 'tmpfs',
          source: 'tmpfs',
          options: ['nosuid', 'strictatime', 'mode=755', 'size=65536k']
        },
        {
          destination: '/dev/pts',
          type: 'devpts',
          source: 'devpts',
          options: [
            'nosuid',
            'noexec',
            'newinstance',
            'ptmxmode=0666',
            'mode=0620',
            'gid=5'
          ]
        },
        {
          destination: '/dev/shm',
          type: 'tmpfs',
          source: 'shm',
          options: ['nosuid', 'noexec', 'nodev', 'mode=1777', 'size=65536k']
        },
        {
          destination: '/dev/mqueue',
          type: 'mqueue',
          source: 'mqueue',
          options: ['nosuid', 'noexec', 'nodev']
        },
        sys_mount(record.userns),
        {
          destination: '/run',
          type: 'tmpfs',
          source: 'tmpfs',
          options: ['rw', 'nosuid', 'nodev', 'mode=755']
        },
        {
          destination: '/etc',
          type: 'none',
          source: join(record.dir, 'etc'),
          ...this.#bind_rw(record)
        },
        {
          destination: '/realness',
          type: 'none',
          source: join(record.dir, 'realness-view'),
          options: ['bind', 'rw']
        },
        ...this.#vault_mounts(record),
        ...this.#org_mounts(record),
        ...pi_mounts({ host_vault: this.host_vault, owner: record.owner }),
        ...models_mounts(this.models_mount),
        ...product_mounts(),
        {
          destination: '/box',
          type: 'none',
          source: box,
          ...this.#bind_rw(record)
        }
      ],
      linux: {
        resources: {
          devices: [{ allow: false, access: 'rwm' }],
          memory: {
            limit: this.mib * MIB,
            swap: this.mib * MIB
          },
          cpu: { quota: this.cpus * CPU_PERIOD, period: CPU_PERIOD },
          pids: { limit: this.pids }
        },
        ...(record.userns
          ? { uidMappings: USERNS_MAP, gidMappings: USERNS_MAP }
          : {}),
        namespaces: [
          ...(record.userns ? [{ type: 'user' }] : []),
          { type: 'pid' },
          { type: 'network', path: netns_path },
          { type: 'ipc' },
          { type: 'uts' },
          { type: 'mount' }
        ]
      }
    }
    write_json(join(record.dir, 'config.json'), config)
  }

  /** k1: mount the model disk once on the halo; boxes bind its contents. */
  async #mount_models() {
    if (!this.models || !exists_sync(this.models)) return null
    const where = join(this.volume, 'models')
    mkdir_sync(where, { recursive: true })
    const mounted = spawn_sync('mountpoint', ['-q', where]).status === 0
    if (!mounted) await run('mount', ['-o', 'loop,ro', this.models, where])
    return where
  }

  async #boot(record) {
    this.models_mount = await this.#mount_models()
    await this.#prepare(record, this.#free_index())
    await this.#runc_create(record)
    await this.runc(record.id, ['start'])
    record.pid = await this.#runc_pid(record.id)
    record.state = ACTOR.move(record.state, ACTOR.states.running)
    record.vsock_path = join(this.box_dir(record.id), 'sock-52')
    record.pty_path = join(this.box_dir(record.id), 'sock-53')
  }

  async create(owner, { paths = null, startup: progress = null } = {}) {
    if (this.closed) throw new HaloError('the halo is parking')
    if (!/^\+[1-9]\d{6,14}$/.test(owner))
      throw new BadRequest('verified owner required')
    await this.check_credit(owner)
    const seed = this.seed_status()
    if (!seed.matches)
      throw new HaloError(
        `the image holds other code: ${seed.mismatches.join('; ')}`
      )
    const id = mint_id()
    const startup = this.#startup(id, progress ?? {})
    const record = new Actor({
      id,
      startup,
      created: now_iso(),
      owner,
      paths,
      last_activity: now_iso(),
      state: ACTOR.states.stopped
    })
    this.creating.add(id)
    try {
      await this.#boot(record)
      await vsock.wait_for_agent(
        record.vsock_path,
        this.boot_timeout,
        this.vsock_port
      )
      await this.#init_actor(record, {
        pi_after_recovery: Boolean(this.sync_url)
      })
      this.#write(record)
    } catch (error) {
      await this.#teardown(record)
      throw error
    } finally {
      this.creating.delete(id)
    }
    await this.#recover(record, startup)
    if (!this.sync_url) await this.#start_pi(record, startup)
    this.trace(id, 'create', {
      owner: record.owner,
      hostname: record.hostname
    })
    return record
  }

  /** k1: a new box pulls its owner's work back from sync before first use. */
  async #recover(record, startup) {
    const { sync_url } = this
    if (!sync_url) return
    const started = Date.now()
    try {
      const { code, out, err } = await startup.run(
        'restoring_files',
        async () => {
          if (!(await wait_for_door(record.vsock_path)))
            LOG.warn(`actor ${record.id} door not open before recovery`)
          const pass = issue_recovery_pass(
            {
              phone: record.owner,
              id: record.id,
              paths: record.paths ?? null,
              ...halo_claim()
            },
            halo_pass_secret()
          )
          const keep_local = host_keep_local({
            host_vault: this.host_vault,
            owner: record.owner
          })
          const result = await vsock.exec_in_guest(
            record.vsock_path,
            [
              '/usr/bin/env',
              `REALNESS_RECOVERY_PASS=${pass}`,
              ...(keep_local.length
                ? [`REALNESS_KEEP_LOCAL=${keep_local.join(',')}`]
                : []),
              '/usr/local/bin/realness-recover',
              sync_url
            ],
            { timeout: RECOVER_SECONDS, port: this.vsock_port }
          )
          await this.#flush(record)
          return result
        },
        { succeeded: result => result.code === 0 }
      )
      this.trace(record.id, 'recover', {
        exit_code: code,
        ms: Date.now() - started,
        out: out.toString().trim().slice(-OUTPUT_TAIL),
        err: err.toString().trim().slice(-OUTPUT_TAIL)
      })
      if (code !== 0)
        LOG.warn(
          `actor ${record.id} recovery exited ${code}: ${err.toString().trim().slice(-OUTPUT_TAIL)}`
        )
    } catch (error) {
      LOG.error(`actor ${record.id} recovery threw`, error)
    }
    await this.#start_pi(record, startup)
  }

  /**
   * The box types the opener on its terminal, as the page would. The guest's
   * own `start-pi` cannot reach the holder from a box, so this loop retypes it
   * while neither Pi nor its launcher runs, until Pi stays up across two checks.
   */
  async #start_pi(record, startup) {
    const started = await startup.run(
      'starting_pi',
      () => this.#type_until_pi(record),
      { succeeded: up => up }
    )
    if (!started) throw new HaloError('Pi did not start in the terminal')
  }

  async #type_until_pi(record) {
    const deadline = Date.now() + this.boot_timeout * MS_PER_SECOND
    let typed = 0
    while (Date.now() < deadline) {
      const { out } = await vsock
        .exec_in_guest(record.vsock_path, ['/bin/sh', '-c', PI_STATE], {
          timeout: this.api_timeout,
          port: this.vsock_port
        })
        .catch(() => ({ out: Buffer.alloc(0) }))
      const state = out.toString().trim()
      if (state === 'pi') return true
      if (state === 'none' && Date.now() - typed > OPENER_RETRY_MS) {
        await this.#type_opener(record).catch(() => {})
        typed = Date.now()
      }
      await sleep(PI_POLL_MS)
    }
    return false
  }

  async #type_opener(record) {
    const pty = await vsock.connect(record.pty_path, PTY_PORT)
    const frame = {
      op: 'data',
      data_b64: Buffer.from('realness -c\r').toString('base64')
    }
    await new Promise(done => {
      pty.socket.write(`${JSON.stringify(frame)}\n`, done)
    })
    pty.socket.destroy()
  }

  async #init_actor(record, { pi_after_recovery = false } = {}) {
    const addr = record.address
    const { code, err } = await vsock.exec_in_guest(
      record.vsock_path,
      [
        ACTOR_INIT,
        record.id,
        String(Math.floor(Date.now() / MS_PER_SECOND)),
        `${addr.guest}/${addr.prefix}`,
        ...(pi_after_recovery ? ['--after-recovery'] : [])
      ],
      { timeout: this.boot_timeout, port: this.vsock_port }
    )
    if (code !== 0)
      throw new HaloError(
        `actor-init on ${record.id} exited ${code}: ${err.toString().trim()}`
      )
    const identity = await this.identity(record.vsock_path)
    Object.assign(record, identity)
  }

  /* node:coverage enable */
  async identity(uds) {
    const output = await vsock.run_ok(
      uds,
      [
        '/bin/sh',
        '-c',
        'printf "%s %s %s\\n" "$(cat /etc/machine-id)" "$(hostname)" "$(cat /proc/sys/kernel/random/boot_id)"'
      ],
      { timeout: this.api_timeout, port: this.vsock_port }
    )
    const [machine_id, hostname, boot_id] = output.trim().split(/\s+/)
    return { machine_id, hostname, boot_id }
  }

  #startup(id, progress = {}) {
    return create_startup_trace({
      id: progress.id ?? random_uuid(),
      started_at: progress.started_at,
      clock: () => performance.now(),
      report: fields => {
        this.trace(id, 'startup-stage', fields)
        progress.report?.({ ...fields, actor_id: id })
      }
    })
  }

  /** The labels a box started now would carry. */
  code_now() {
    return {
      halo: halo_code(),
      image: read_code_stamp(join(dirname(this.template), 'template-code'))
    }
  }

  /**
   * An idle actor that runs old code starts over on a fresh disk before it
   * works, so it runs what the halo would give it now and its start copy is
   * new. A busy one keeps its work.
   * @param {Actor} record
   */
  async #current(record) {
    if (this.is_busy(record.id)) return
    const stale = stale_code(record.code, this.code_now())
    if (!stale.length) return
    if (
      record.state === ACTOR.states.running &&
      (await sessions_busy(record, this.vsock_port).catch(() => [])).length
    )
      return
    this.trace(record.id, 'code-wipe', { stale })
    LOG.info(`actor ${record.id} runs old ${stale.join(' and ')} code; wiping`)
    const wiped = await this.lock.run(() => this.#wipe(record.id))
    if (!wiped) return
    const startup = this.#startup(record.id)
    if (this.sync_url) await this.#recover(wiped, startup)
    else await this.#start_pi(wiped, startup)
  }

  /**
   * The actor's disk goes; its record stays, so its id still answers. It
   * boots from the image; the caller then takes a new start copy from sync.
   * An actor another call already wiped is left alone.
   * @param {string} id
   * @returns {Promise<Actor | null>}
   */
  async #wipe(id) {
    const record = this.get(id)
    if (!stale_code(record.code, this.code_now()).length) return null
    await this.#release_runtime(record)
    for (const name of readdir_sync(record.dir))
      if (name !== 'actor.json')
        rm_sync(join(record.dir, name), { recursive: true, force: true })
    record.state = ACTOR.move(record.state, ACTOR.states.stopped)
    await this.#boot(record)
    await vsock.wait_for_agent(
      record.vsock_path,
      this.boot_timeout,
      this.vsock_port
    )
    await this.#init_actor(record, {
      pi_after_recovery: Boolean(this.sync_url)
    })
    this.#write(record)
    return record
  }

  /* node:coverage disable */
  async ensure_running(id) {
    const record = this.get(id)
    if (record.state !== ACTOR.states.stopped) {
      const running = await this.runc(id, ['state'])
        .then(({ stdout }) => JSON.parse(stdout).status === 'running')
        .catch(() => false)
      if (!running) {
        record.state = ACTOR.move(record.state, ACTOR.states.stopped)
        this.#write(record)
      }
    }
    await this.#current(record)
    if (this.get(id).state !== ACTOR.states.running) await this.reload(id)
    return this.get(id)
  }

  async exec(
    id,
    argv,
    { cwd = null, stdin = Buffer.alloc(0), timeout = null } = {}
  ) {
    check_command(argv, cwd)
    const record = await this.ensure_running(id)
    const started = Date.now()
    const work = `exec:${random_uuid()}`
    this.begin_work(id, work)
    try {
      const { code, out, err } = await vsock.exec_in_guest(
        record.vsock_path,
        argv,
        {
          cwd,
          stdin,
          timeout: timeout ?? 0,
          port: this.vsock_port
        }
      )
      await this.#flush(record)
      this.trace(record.id, 'exec', {
        argv,
        exit_code: code,
        ms: Date.now() - started
      })
      return {
        exit_code: code,
        stdout_b64: out.toString('base64'),
        stderr_b64: err.toString('base64')
      }
    } finally {
      this.end_work(id, work)
    }
  }

  /**
   * Run a command in the box and stream its output, as ActorStore does: the
   * byte counts, and `spill_path` when output was too big to stream whole.
   * @param {string} id
   * @param {string[]} argv
   * @param {Parameters<import('./actors.js').ActorStore['exec_stream']>[2]} [options]
   * @returns {ReturnType<import('./actors.js').ActorStore['exec_stream']>}
   */
  async exec_stream(id, argv, options = {}) {
    check_command(argv, options.cwd ?? null)
    const record = await this.ensure_running(id)
    const work = `exec:${random_uuid()}`
    let stdout_bytes = 0
    let stderr_bytes = 0
    this.begin_work(id, work)
    try {
      const result = await vsock.exec_in_guest_stream(record.vsock_path, argv, {
        timeout: options.timeout ?? 0,
        port: this.vsock_port,
        signal: options.signal,
        on_output: chunk => {
          if (chunk.stream === 'stdout') stdout_bytes += chunk.data.length
          else stderr_bytes += chunk.data.length
          options.on_output?.(chunk)
        },
        cwd: options.cwd ?? null,
        stdin: options.stdin ?? Buffer.alloc(0),
        env: options.env,
        inherit_env: options.inherit_env,
        spill: options.spill
      })
      return {
        exit_code: result.code,
        stdout_bytes,
        stderr_bytes,
        ...(result.error ? { error: result.error } : {}),
        ...(result.spill_path ? { spill_path: result.spill_path } : {})
      }
    } finally {
      this.end_work(id, work)
    }
  }

  /* node:coverage enable */
  async #flush(record) {
    try {
      await vsock.run_ok(record.vsock_path, ['/bin/sync'], {
        timeout: this.api_timeout,
        port: this.vsock_port
      })
    } catch {}
  }

  async flush_all() {
    await Promise.all(this.live_actors().map(record => this.#flush(record)))
  }

  touch(id) {
    return this.lock.run(() => {
      const record = this.get(id)
      record.last_activity = now_iso()
      this.#write(record)
      return record
    })
  }

  park() {
    this.closed = true
    return this.lock.run(async () => {
      for (const record of this.live_actors()) {
        if (this.is_busy(record.id)) {
          this.reopen()
          return { ok: false, reason: `${record.id} is busy` }
        }
        await this.#idle(record.id, 'disk')
      }
      return { ok: true }
    })
  }

  reopen() {
    this.closed = false
  }

  /**
   * Box tiers: memory keeps the box running (the warm tier), disk destroys it.
   * Retire and export mirror the Firecracker lifecycle: a box is removed once
   * its export is written. A directory with no actor.json and no create in
   * flight is a create that died; its mounts and files go.
   */
  sweep({ now = Date.now() } = {}) {
    return this.lock.run(async () => {
      const done = []
      for (const id of this.incomplete()) {
        if (this.creating?.has(id)) continue
        LOG.warn(`removing incomplete box directory: ${id}`)
        await this.#teardown({ id, dir: join(this.volume, id) })
        done.push({ id, step: 'remove' })
      }
      for (const record of this.list()) {
        if (this.is_busy(record.id)) continue
        const step = next_step(record, now, { synced: Boolean(this.sync_url) })
        if (!step) continue
        if (
          record.state !== ACTOR.states.stopped &&
          (await this.keeps_awake(record))
        )
          continue
        if (step === 'memory') await this.#idle(record.id, 'memory')
        else if (step === 'disk') await this.#idle(record.id, 'disk')
        else if (step === 'retire') await this.#destroy(record.id)
        else if (step === 'export') {
          await this.export(record.id)
          await this.#teardown(record)
        } else continue
        done.push({ id: record.id, step })
      }
      return done
    })
  }

  /** A pane running a job keeps the box awake: its activity is now. */
  async keeps_awake(record) {
    const busy = await sessions_busy(record, this.vsock_port)
    if (!busy.length) return false
    record.last_activity = now_iso()
    this.#write(record)
    LOG.info(`actor ${record.id} kept awake by ${busy.join(', ')}`)
    return true
  }

  /** memory keeps the box alive; disk destroys it. Work lives in the harness/sync. */
  idle(id, tier = 'memory') {
    return this.lock.run(() => this.#idle(id, tier))
  }

  /* node:coverage disable */
  async #idle(id, tier) {
    if (tier !== 'memory' && tier !== 'disk')
      throw new BadRequest(
        `unknown idle tier '${tier}'; expected memory or disk`
      )
    const record = this.get(id)
    if (
      record.state === ACTOR.states.running ||
      record.state === ACTOR.states.idle
    ) {
      await this.#flush(record)
      if (tier === 'disk') {
        await this.runc(id, ['kill', 'KILL']).catch(() => {})
        await this.runc(id, ['delete', '--force']).catch(() => {})
        if (record.realness) shed_caches(record.realness)
      }
      record.state = ACTOR.move(
        record.state,
        tier === 'disk' ? ACTOR.states.stopped : ACTOR.states.idle
      )
      this.#write(record)
    }
    this.trace(id, 'idle', { tier })
    LOG.info(`actor ${id} idle (${tier} tier)`)
    return this.get(id)
  }

  reload(id) {
    return this.lock.run(() => this.#reload(id))
  }

  async #reload(id) {
    const record = this.get(id)
    /** Right after a hard stop the init can still look alive; only an agent that answers is a running box. */
    const running =
      record.state === ACTOR.states.running && (await this.#answers(record))
    if (!running) await this.check_credit(record.owner)
    if (running) {
      await this.#start_pi(record, this.#startup(id))
      return record
    }
    record.last_activity = now_iso()
    if (record.state === ACTOR.states.idle) {
      record.state = ACTOR.move(record.state, ACTOR.states.running)
      this.#write(record)
      this.trace(id, 'reload', { from_memory: true })
      await this.#start_pi(record, this.#startup(id))
      return record
    }
    await this.#release_runtime(record)
    await this.#boot(record)
    await vsock.wait_for_agent(
      record.vsock_path,
      this.boot_timeout,
      this.vsock_port
    )
    await this.#init_actor(record, { pi_after_recovery: true })
    this.#write(record)
    await this.#start_pi(record, this.#startup(id))
    this.trace(id, 'reload', { from_memory: false })
    return this.get(id)
  }

  async #answers(record) {
    try {
      await vsock.wait_for_agent(record.vsock_path, 2, this.vsock_port)
      return true
    } catch {
      return false
    }
  }

  /* node:coverage enable */
  destroy(id) {
    return this.lock.run(() => this.#destroy(id))
  }

  async #destroy(id) {
    const record = this.get(id)
    await this.#teardown(record)
    return record
  }

  async #release_runtime(record) {
    await this.runc(record.id, ['kill', 'KILL']).catch(() => {})
    await this.runc(record.id, ['delete', '--force']).catch(() => {})
    this.#network_down(record)
    await run('umount', ['-l', join(record.dir, 'realness-view')]).catch(
      () => {}
    )
    await run('umount', ['-l', join(record.dir, 'root')]).catch(() => {})
    await run('umount', ['-l', join(record.dir, 'base')]).catch(() => {})
    await run('umount', ['-l', join(record.dir, 'base-raw')]).catch(() => {})
  }

  async #teardown(record) {
    await this.#release_runtime(record)
    const dir = join(this.volume, record.id)
    rm_sync(dir, { recursive: true, force: true })
    rm_sync(join(this.published_dir, record.id), {
      recursive: true,
      force: true
    })
    rm_sync(join(this.versions_dir, record.id), {
      recursive: true,
      force: true
    })
  }

  #write(record) {
    write_json(join(this.volume, record.id, 'actor.json'), record.stored())
  }

  /** A box whose init died (a hard stop, a VM restart) reads as stopped. */
  get(id) {
    if (!ID.test(id)) throw new NotFound(id)
    const path = join(this.volume, id, 'actor.json')
    if (!exists_sync(path)) throw new NotFound(id)
    const record = new Actor(JSON.parse(read_file_sync(path, 'utf8')))
    if (
      record.state !== ACTOR.states.stopped &&
      record.pid &&
      !alive(record.pid)
    )
      record.state = ACTOR.states.stopped
    return record
  }

  list() {
    if (!exists_sync(this.volume)) return []
    return readdir_sync(this.volume, { withFileTypes: true })
      .filter(
        entry =>
          entry.isDirectory() &&
          !NON_ACTOR_DIRS.has(entry.name) &&
          ID.test(entry.name)
      )
      .filter(entry => exists_sync(join(this.volume, entry.name, 'actor.json')))
      .map(entry => this.get(entry.name))
  }

  /** Free bytes on the actors volume; Infinity when it cannot be read. */
  free_bytes() {
    try {
      const { bsize, bavail } = statfs_sync(this.volume)
      return bsize * bavail
    } catch {
      return Infinity
    }
  }

  /** Actor directories that have no actor.json. */
  incomplete() {
    if (!exists_sync(this.volume)) return []
    return readdir_sync(this.volume, { withFileTypes: true })
      .filter(
        entry =>
          entry.isDirectory() &&
          !NON_ACTOR_DIRS.has(entry.name) &&
          MINTED.test(entry.name) &&
          !exists_sync(join(this.volume, entry.name, 'actor.json'))
      )
      .map(entry => entry.name)
  }

  live_actors() {
    return this.list().filter(record => record.state === ACTOR.states.running)
  }

  /* node:coverage disable */
  async receive_log(id, log) {
    await this.ensure_running(id)
    const bytes = Buffer.from(JSON.stringify(log), 'utf8')
    const digest = create_hash('sha256').update(bytes).digest('hex')
    const snapshot = `${HANDSOVER}.${digest}`
    const result = await this.exec(
      id,
      [
        'sh',
        '-c',
        `mkdir -p $(dirname ${HANDSOVER}) && tee ${snapshot} >/dev/null && ln -sfn ${snapshot} ${HANDSOVER}.next && mv -Tf ${HANDSOVER}.next ${HANDSOVER}`
      ],
      { stdin: bytes }
    )
    if (result.exit_code !== 0)
      throw new BadRequest('could not leave the session log')
    return { written: true }
  }

  /** execFile has no `input`; tar reads the archive from stdin here. */
  async copy_out(id, tree, dest) {
    if (
      typeof tree !== 'string' ||
      !tree.startsWith('/') ||
      tree.split('/').includes('..')
    )
      throw new BadRequest('path must be absolute, with no .. segments')
    const result = await this.exec(id, ['tar', '-czf', '-', '-C', tree, '.'])
    if (result.exit_code !== 0)
      throw new BadRequest(`nothing to copy at ${tree}`)
    rm_sync(dest, { recursive: true, force: true })
    mkdir_sync(dest, { recursive: true })
    const untar = spawn_sync(
      'tar',
      ['-xzf', '-', '-C', dest, '--no-same-owner', '--no-same-permissions'],
      { input: Buffer.from(result.stdout_b64, 'base64') }
    )
    if (untar.status !== 0) {
      rm_sync(dest, { recursive: true, force: true })
      throw new HaloError(`could not unpack ${tree}: ${untar.stderr}`)
    }
  }

  publish(id, tree = '/realness/site', _site = id) {
    return this.publishing.run(async () => {
      const target = join(this.published_dir, id)
      const staging = join(this.published_dir, `.${id}.part`)
      await this.copy_out(id, tree, staging)
      rm_sync(target, { recursive: true, force: true })
      rename_sync(staging, target)
      const files = list_files(target)
      const published = {
        id,
        path: tree,
        files: files.length,
        bytes: files.reduce((sum, file) => sum + stat_sync(file).size, 0),
        url: `/s/${id}/`
      }
      this.trace(id, 'publish', published)
      return published
    })
  }

  published_site(id) {
    if (!ID.test(id)) return null
    const root = join(this.published_dir, id)
    return exists_sync(root) && stat_sync(root).isDirectory() ? root : null
  }

  /** Whether the image holds the actor code this halo was shipped with. */
  seed_status() {
    const code = read_code_stamp(join(dirname(this.template), 'template-code'))
    const expected = this.actor_code()
    const matches = same_code(code, expected)
    return {
      built: exists_sync(this.template),
      code,
      matches,
      mismatches: matches ? [] : [`image: ${code} != ${expected}`],
      record: null
    }
  }

  /** Boxes use the template rootfs directly; there is no reflink to warn about. */
  reflink_warning() {
    return null
  }

  ensure_seed() {
    return Promise.resolve(this.seed_status())
  }

  /* node:coverage enable */
  exports() {
    if (!exists_sync(this.exports_dir)) return []
    return readdir_sync(this.exports_dir)
      .filter(name =>
        exists_sync(join(this.exports_dir, name, 'manifest.json'))
      )
      .map(name =>
        JSON.parse(
          read_file_sync(join(this.exports_dir, name, 'manifest.json'), 'utf8')
        )
      )
  }

  /** Export tars the actor's harness dir - no disk to mount. */
  async export(id) {
    const record = this.get(id)
    await this.#idle(id, 'disk')
    const target = join(this.exports_dir, id)
    const staging = join(this.exports_dir, `.${id}.part`)
    rm_sync(staging, { recursive: true, force: true })
    mkdir_sync(staging, { recursive: true })
    const artifacts = join(staging, 'artifacts.tar.gz')
    await run('tar', ['-czf', artifacts, '-C', record.dir, ...ARTIFACT_PATHS])
    const trace_path = this.trace_path(id)
    const trace_text = exists_sync(trace_path)
      ? read_file_sync(trace_path, 'utf8')
      : ''
    write_file_sync(join(staging, 'trace.jsonl'), trace_text)
    const manifest = {
      schema: 1,
      id,
      exported: now_iso(),
      actor: {
        id: record.id,
        created: record.created,
        machine_id: record.machine_id,
        hostname: record.hostname,
        owner: record.owner
      },
      artifacts: {
        path: 'artifacts.tar.gz',
        bytes: stat_sync(artifacts).size,
        sha256: sha256_file(artifacts),
        paths: ARTIFACT_PATHS
      },
      trace: { path: 'trace.jsonl', bytes: Buffer.byteLength(trace_text) }
    }
    write_json(join(staging, 'manifest.json'), manifest)
    rm_sync(target, { recursive: true, force: true })
    rename_sync(staging, target)
    this.trace(id, 'export')
    return manifest
  }

  /* node:coverage disable */
  /** A new box with the export's files and trace; another owner's export is a 404. */
  async restore(export_id, owner, { start = true } = {}) {
    await this.check_credit(owner)
    const export_dir = join(this.exports_dir, export_id)
    const manifest_path = join(export_dir, 'manifest.json')
    if (!ID.test(export_id) || !exists_sync(manifest_path))
      throw new NotFound(`export ${export_id}`)
    const manifest = JSON.parse(read_file_sync(manifest_path, 'utf8'))
    if (!manifest.actor?.owner || manifest.actor.owner !== owner)
      throw new NotFound(`export ${export_id}`)
    const artifacts = join(export_dir, manifest.artifacts.path)
    const digest = sha256_file(artifacts)
    if (manifest.artifacts.sha256 && digest !== manifest.artifacts.sha256)
      throw new BadRequest(`export ${export_id} is corrupt`)
    const record = await this.create(owner)
    try {
      await this.lock.run(async () => {
        await this.#idle(record.id, 'disk')
        const old = manifest.artifacts.paths ? record.dir : record.realness
        await run('tar', ['-xzf', artifacts, '-C', old, '--no-same-owner'])
        const exported_trace = join(export_dir, 'trace.jsonl')
        if (exists_sync(exported_trace)) {
          const trace_path = this.trace_path(record.id)
          const current = exists_sync(trace_path)
            ? read_file_sync(trace_path, 'utf8')
            : ''
          write_file_sync(
            trace_path,
            read_file_sync(exported_trace, 'utf8') + current
          )
        }
        this.trace(record.id, 'restore', {
          owner: record.owner,
          source: export_id,
          artifacts_sha256: digest
        })
        if (start) await this.#reload(record.id)
      })
    } catch (error) {
      LOG.warn(`restore of ${export_id} failed, rolling back`)
      await this.destroy(record.id).catch(() => {})
      throw error
    }
    LOG.info(`actor ${record.id} restored from ${export_id}`)
    return this.get(record.id)
  }

  /* node:coverage enable */
  site_versions() {
    return []
  }

  restore_site() {
    throw new NotFound('no site versions')
  }

  unpublish_site() {
    throw new NotFound('no site')
  }
}
