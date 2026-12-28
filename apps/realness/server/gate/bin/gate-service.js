#!/usr/bin/env node
import { halo_pass_secret } from '#root/src/sign-on/node/halo-secret.js'
import { MS_PER_MINUTE } from '#root/lib/units.js'
import { make_gate, one_halo } from '#root/src/gate/gate.js'
import { placed_halos } from '#root/src/gate/placement.js'
import {
  gce_start,
  lima_start,
  make_waker,
  tcp_probe
} from '#root/src/gate/wake.js'
import { execFile as exec_file } from 'node:child_process'
import { fileURLToPath as file_path } from 'node:url'
import { promisify } from 'node:util'
import { phone_identity } from '#root/src/proxy/identity.js'
import { gcloud_token, metadata_token } from '#root/src/can/gcs.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { environment_settings } from '#root/src/settings/environments.js'
import { parseArgs as parse_args } from 'node:util'
import { explain_halo } from '#root/src/gate/halo-status.js'
import { read_status } from '#root/src/sync/halo-status.js'
import { sync_records } from '#root/src/gate/sync-records.js'
import {
  HALO_INTENT,
  lifecycle_html,
  lifecycle_key,
  read_lifecycle
} from '#root/src/sync/halo-lifecycle.js'

const DEFAULT_PORT = 8792

const { env } = process
/** The gate names its environment on the command line; sync's address comes from it. */
const { values: args } = parse_args({
  options: { environment: { type: 'string' } }
})
const { sync_url } = environment_settings(args.environment ?? '').services
const secret = halo_pass_secret(env)?.trim()
if (!secret) throw new Error('gate needs HALO_PASS_SECRET')
const token = env.K_SERVICE ? metadata_token() : gcloud_token()
const identify = phone_identity({
  project: env.IDENTITY_PROJECT,
  bucket: env.PINS_BUCKET,
  storage: env.PINS_DIR ? store_of(disk(env.PINS_DIR)) : undefined,
  token
})
const origins = (env.ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean)
/**
 * The gate holds no bucket access: its records go through sync, whose rules
 * allow only the woken halo's lifecycle and the placements.
 */
const records = () =>
  sync_records({
    url: sync_url,
    secret,
    halo: String(env.GATE_HALO_NAME)
  })

/** hs-n2: the placement reads and writes through sync. */
const store = () => {
  const sync = records()
  return {
    read: key => sync.get(key),
    write: (key, body) => sync.put(key, body)
  }
}

/**
 * hs-n2: with GATE_HALOS each person keeps one halo; with GATE_HALO everyone
 * shares it. hs-n1 runs both halos on the same code, so this is a config change.
 */
const halo_for = env.GATE_HALOS
  ? placed_halos({ addresses: JSON.parse(env.GATE_HALOS), ...store() })
  : /** @type {(who: { phone: string, actor?: string }) => Promise<{ host: string, port: number, api_port: number }>} */ (
      (() => {
        const one = one_halo(
          /** @type {string} */ (env.GATE_HALO),
          env.GATE_API_PORT ? Number(env.GATE_API_PORT) : undefined
        )
        return () => Promise.resolve(one())
      })()
    )

/** How long the gate trusts the halo's last actor report, in milliseconds. */
const ROSTER_MS = 60_000

/**
 * Whether the named halo last reported the named actor. A stale client asking
 * for an actor that no longer exists must not wake the machine, so this reads
 * the report the halo publishes and says no. No report means no answer, and
 * the wake goes ahead.
 */
const roster = () => {
  const name = String(env.GATE_HALO_NAME ?? '')
  /** @type {{ at: number, actors: string[] | null }} */
  let cached = { at: 0, actors: null }
  return async ({ actor }) => {
    if (!name) return true
    if (Date.now() - cached.at > ROSTER_MS) {
      const file = await records()
        .get(`halos/${name}/status.html`)
        .catch(() => null)
      const read = file ? read_status(file.body.toString('utf8')) : null
      cached = {
        at: Date.now(),
        actors: read ? read.actors.map(item => item.id).filter(Boolean) : null
      }
    }
    return !cached.actors || cached.actors.includes(actor)
  }
}

/** A probe needs a halo, not a person; this phone only picks the first one. */
const PROBE_PHONE = '+14155550000'

/** A local wake boots the Lima VM and the stack, longer than a cloud start. */
const LOCAL_WAKE_DEADLINE_MS = 3 * MS_PER_MINUTE

const webspace = file_path(
  new URL('../../../tools/control/bin/webspace.js', import.meta.url)
)

/** Off GCP, the local Lima halo wakes the way `realness local halo wake` starts it. */
const local_start = () =>
  lima_start({
    run: () =>
      promisify(exec_file)(process.execPath, [
        webspace,
        'local',
        'halo',
        'wake'
      ]),
    log: error => console.error(`gate: lima start failed: ${error.message}`)
  })

/** Wake is on only when the gate knows which instance it may start. */
const waker = () => {
  const name = env.GATE_HALO_NAME
  const zone = env.GATE_HALO_ZONE
  if (!name || (!zone && env.K_SERVICE)) return undefined
  return make_waker({
    ...(zone ? {} : { deadline_ms: LOCAL_WAKE_DEADLINE_MS }),
    /** Any halo answers the probe; which one does not matter for liveness. */
    probe: async () => tcp_probe(await halo_for({ phone: PROBE_PHONE })),
    start: zone
      ? gce_start({
          project: String(env.GATE_HALO_PROJECT ?? env.IDENTITY_PROJECT),
          zone,
          name,
          token: async () => String(await token())
        })
      : local_start(),
    read_intent: async () => {
      const file = await records().get(lifecycle_key(name))
      return file ? read_lifecycle(file.body.toString('utf8')) : null
    },
    write_intent: record =>
      records().put(lifecycle_key(name), lifecycle_html(record)),
    stage: stage => console.info(`gate: ${name}: ${stage}`)
  })
}

/** Off GCP, the local launcher records what the halo is doing; say that. */
const unreachable = env.K_SERVICE
  ? undefined
  : () => explain_halo(undefined, { parked: parked.last() })

/** Whether the halo last recorded itself parked; a read only, never a wake. */
const parked = (() => {
  const name = String(env.GATE_HALO_NAME ?? '')
  /** @type {{ at: number, value: boolean }} */
  let cached = { at: 0, value: false }
  const check = async () => {
    if (!name) return false
    if (Date.now() - cached.at < ROSTER_MS) return cached.value
    const file = await records()
      .get(lifecycle_key(name))
      .catch(() => null)
    const intent = file ? read_lifecycle(file.body.toString('utf8')) : null
    const sleeping =
      intent?.intent === HALO_INTENT.states.parked ||
      intent?.intent === HALO_INTENT.states.stopping
    cached = { at: Date.now(), value: sleeping }
    return cached.value
  }
  check.last = () => cached.value
  check.reset = () => {
    cached = { at: 0, value: false }
  }
  return check
})()

const gate = make_gate({
  identify,
  halo_for,
  secret,
  origins,
  wake: waker(),
  parked,
  unreachable,
  holds: roster()
})

const port = Number(env.PORT ?? DEFAULT_PORT)
const listen = env.LISTEN ?? (env.K_SERVICE ? '0.0.0.0' : '127.0.0.1')
gate.listen(port, listen, () =>
  console.info(`gate on ${listen}:${port} -> ${env.GATE_HALO}`)
)
