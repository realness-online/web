/**
 * The sync service over HTTP. Every request: phone token, then `can()`,
 * then storage, then one log line with phone numbers hashed.
 *
 *   GET    /people/+A/posters/     list a folder (trailing slash)
 *   GET    /people/+A/vault/?deep  every file below, name to version
 *   GET    /people/+A/vault/?deep=stats  every file below, name to size and update
 *   GET    /people/+A/?version=V   every file holding that version
 *   GET    /people/+A/index.html.gz
 *   PUT    /people/+A/vault/note.md   If-Match: "<version>" or If-None-Match: *
 *          Content-Encoding: gzip and X-Version: "<plain hash>" optional; a
 *          gzip body is unpacked as it streams in and checked against it
 *   DELETE /people/+A/vault/note.md   If-Match optional
 *
 * No token is a stranger; a bad token is 401. Denial is 403 whether or not
 * the file exists, because the check runs before storage is touched.
 *
 * Browsers may call it only from `origins`, the sites allowed to read and write.
 */
import { answer_release } from '#root/lib/release.js'
import { session_write } from './straight-through.js'
import { is_vault_note, vault_events } from './vault-events.js'
import { hold_refused, keep_refusal } from './refusals.js'
import {
  CHAT_ACTOR,
  CHAT_HEADER,
  chat_target,
  decide_change,
  hold_change,
  is_actor,
  owned_target
} from './quarantine.js'
import {
  createHash as create_hash,
  timingSafeEqual as timing_safe_equal
} from 'node:crypto'
import { createServer as create_server } from 'node:http'
import {
  createGunzip as create_gunzip,
  gunzipSync as gunzip_sync
} from 'node:zlib'
import { can, identify, is_person_path } from '#root/src/can/index.js'
import {
  issue_halo_pass,
  verify_halo_pass,
  verify_record_pass,
  record_halo
} from '#root/src/sign-on/node/halo-pass.js'
import { verify_gate_pass } from '#root/src/sign-on/node/gate-pass.js'
import { run_halo_alerts } from './halo-alerts.js'
import { halo_health } from './halo-watch.js'
import { site_request } from './sites.js'
import {
  harness_path,
  recovery_path,
  verify_harness_pass,
  verify_recovery_pass
} from '#root/src/sign-on/node/recovery-pass.js'
import {
  conflict_texts,
  conflicts_html,
  with_sizes,
  load_conflicts,
  resolve_conflict
} from '#root/src/files/conflicts.js'
import { skipped } from '#root/src/files/skip.js'
import { org_route, RouteStatus } from './org-routes.js'
import {
  granted_orgs,
  members_key,
  org_note,
  org_plans,
  orgs_of,
  orgs_with_people,
  read_org,
  read_org_along,
  text_of
} from './orgs.js'
import { read_members } from '#root/src/can/members.js'
import { read_frontmatter } from './frontmatter.js'
import { itemid_cache } from './vault-itemids.js'
import { note_cache } from './vault-notes.js'
import { public_plans } from './public-plans.js'
import { plan_graph } from './plan-graph.js'
import { is_plan_path, plan_listed, plan_summary } from './vault-plans.js'
import { admins as admin_list, network_people } from './admins.js'
import { keeper } from './trash.js'
import { git_token, GitRefused } from './git.js'
import { HTTP } from '#root/lib/http.js'
import { item_html } from '#root/lib/items.js'
import { MIB } from '#root/lib/units.js'
import { folder_index, folder_of } from '#root/src/sync/folder-index.js'
import {
  LIMIT_DEFAULT,
  attachment_path,
  vault_door
} from '#root/src/sync/vault.js'
import { org_source, storage_source } from '#root/src/sync/vault-source.js'
import {
  clippings_html,
  file_clipping,
  unfile_clipping,
  waiting_clippings
} from '#root/src/sync/clipping.js'
import { timed_steps, timing } from '#root/src/sync/timing.js'
import {
  person_approve_gate,
  person_dashboard,
  person_gates,
  person_undo_gate
} from '#root/src/sync/dashboard.js'
import { remember_answer } from '#root/src/sync/remember.js'
import {
  person_link,
  person_skip,
  person_suggestions
} from '#root/src/sync/plan-suggest.js'
import { person_feeds } from '#root/src/sync/feeds.js'
import {
  articles_html,
  files_html,
  hits_html,
  note_html,
  pages_html,
  plans_html
} from './vault-items.js'

/** Plans others share with everyone change rarely, so one look serves a minute. */
const COMMONS_MS = 60_000
const LIMIT_MIB = 10
const HASH_SHOWN = 12

const LIMIT = LIMIT_MIB * MIB
/** A gzip body may unpack to this much: text packs about five to one. */
const PLAIN_RATIO = 8
const PLAIN_LIMIT = LIMIT * PLAIN_RATIO
const PHONES = /\+[1-9]\d{6,14}/g

/** Logs hash numbers and never store them raw. */
const hash_phones = text =>
  text.replace(
    PHONES,
    phone =>
      `#${create_hash('sha256').update(phone).digest('hex').slice(0, HASH_SHOWN)}`
  )

/**
 * Pins live at `pins/+A`, written once; `can()` denies that root to everyone.
 * A pin never changes once written, so each is read from storage only once.
 */
/**
 * One uid per number, kept under `prefix`. Each issuer keeps its own pins,
 * since a uid means something only to the issuer that made it.
 * @param {any} storage A `can` store.
 * @param {string} [prefix]
 */
export const storage_pins = (storage, prefix = 'pins') => {
  const known = new Map()
  return {
    async claim(phone, uid) {
      if (known.has(phone)) return known.get(phone)
      let pinned = uid
      try {
        await storage.put(`${prefix}/${phone}`, uid, { if_absent: true })
      } catch (error) {
        if (error.code !== 'conflict') throw error
        pinned = (await storage.get(`${prefix}/${phone}`))?.body.toString(
          'utf8'
        )
      }
      if (pinned) known.set(phone, pinned)
      return pinned
    }
  }
}

/** Where Realness sign-in keeps its pins, apart from Firebase's. */
export const PINS_REALNESS = 'pins-realness'

class Status extends Error {
  constructor(status) {
    super(String(status))
    this.status = status
  }
}

const action_for = (method, path) =>
  ({
    GET: path.endsWith('/') || path === '' ? 'list' : 'get',
    HEAD: path.endsWith('/') || path === '' ? undefined : 'get',
    PUT: 'write',
    DELETE: 'delete'
  })[method]

const version_from = value => value?.replace(/^W\//, '').replace(/^"|"$/g, '')

const request_path = url => {
  try {
    return decodeURIComponent((url ?? '/').split('?')[0].slice(1))
  } catch {
    return null
  }
}

const read_body = async request => {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > LIMIT) throw new Status(HTTP.PAYLOAD_TOO_LARGE)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const VERSION_LENGTH = 22

/**
 * A write's body, hashed as it arrives: `X-Version` must match the plain
 * bytes' hash, which is `version_of` from src/files/version.js. A gzip body
 * is unpacked on the way to the hash and kept packed; the sent bytes count
 * against the limit, the plain bytes against a looser one.
 */
const read_write = async request => {
  const encoding = request.headers['content-encoding'] ?? 'identity'
  if (!['gzip', 'identity'].includes(encoding))
    throw new Status(HTTP.UNSUPPORTED_MEDIA_TYPE)
  const hash = create_hash('sha256')
  const gunzip = encoding === 'gzip' ? create_gunzip() : null
  gunzip?.on('error', () => {})
  const unpacked = gunzip && unpack(gunzip, hash)
  unpacked?.catch(() => {})
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > LIMIT) throw new Status(HTTP.PAYLOAD_TOO_LARGE)
    chunks.push(chunk)
    if (gunzip) gunzip.write(chunk)
    else hash.update(chunk)
  }
  if (gunzip) {
    gunzip.end()
    await unpacked
  }
  const claimed = version_from(request.headers['x-version'])
  if (claimed && claimed !== hash.digest('base64url').slice(0, VERSION_LENGTH))
    throw new Status(HTTP.BAD_REQUEST)
  return { body: Buffer.concat(chunks), packed: Boolean(gunzip) }
}

/** Feed unpacked bytes to the hash; bad gzip is a 400, a bomb a 413. */
const unpack = async (gunzip, hash) => {
  let size = 0
  try {
    for await (const chunk of gunzip) {
      size += chunk.length
      if (size > PLAIN_LIMIT) throw new Status(HTTP.PAYLOAD_TOO_LARGE)
      hash.update(chunk)
    }
  } catch (error) {
    gunzip.destroy()
    throw error instanceof Status ? error : new Status(HTTP.BAD_REQUEST)
  }
}

/**
 * The meta a write may carry, each as an `x-meta-*` header: what we know
 * about the data that its bytes cannot say. Anything else is refused.
 */
const META_HEADERS = {
  sold: 'x-meta-sold',
  fullLocale: 'x-meta-full-locale',
  created: 'x-meta-created'
}

/** `created` is an ISO time; storage keeps the earliest. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const META_LIST = Object.values(META_HEADERS).join(', ')

/** A write's meta from its headers; an unknown `x-meta-*` is a bad request. */
const meta_from = headers => {
  const known = new Set(Object.values(META_HEADERS))
  if (
    Object.keys(headers).some(
      name => name.startsWith('x-meta-') && !known.has(name)
    )
  )
    throw new Status(HTTP.BAD_REQUEST)
  const created = headers[META_HEADERS.created]
  if (
    created !== undefined &&
    (!ISO_TIME.test(created) || Number.isNaN(Date.parse(created)))
  )
    throw new Status(HTTP.BAD_REQUEST)
  return Object.fromEntries(
    Object.entries(META_HEADERS)
      .filter(([, header]) => typeof headers[header] === 'string')
      .map(([key, header]) => [key, String(headers[header])])
  )
}

/** A file's meta as response headers. */
const meta_headers = (meta = {}) =>
  Object.fromEntries(
    Object.entries(META_HEADERS)
      .filter(([key]) => typeof meta[key] === 'string')
      .map(([key, header]) => [header, meta[key]])
  )

const PREFLIGHT = {
  'access-control-allow-methods': 'GET, HEAD, PUT, DELETE, POST',
  'access-control-allow-headers': `authorization, content-type, content-encoding, if-match, if-none-match, x-version, ${CHAT_HEADER}, ${META_LIST}`,
  'access-control-max-age': '600'
}

/**
 * A harness pass reaches only the owner's harness paths; a recovery pass is
 * read-only and stays in its own tree; a halo pass is limited to its site;
 * everyone else goes through `can()`.
 */
/**
 * A harness reaches an org's files only while its owner is a member, with
 * the owner's rights, and never the members page. A pass limited to paths
 * names orgs as `orgs/+name` or deeper; one with no limit reaches every org
 * its owner is in.
 */
const harness_org_allowed = ({ action, org, path, who }) => {
  const rest = path.split('/').slice(2).join('/')
  if (rest.split('/').at(-1) === 'members.html' || skipped(rest)) return false
  const { paths } = who
  if (
    paths &&
    !paths.some(
      allowed =>
        allowed.startsWith('orgs/+') &&
        (path === allowed || path.startsWith(`${allowed}/`))
    )
  )
    return false
  return can({ phone: who.harness }, action, path, [], org)
}

/**
 * Whoever a request resolved to. A person's token gives `phone` (and
 * `instance` when it comes from a VM); a pass gives exactly one of
 * `harness`, `recovery`, or `halo`, with the `paths` it may touch.
 * @typedef {object} Caller
 * @property {string} [phone]
 * @property {boolean} [instance]
 * @property {boolean} [admin] set for folders whose rules ask
 * @property {string} [harness] the harness owner's phone
 * @property {string} [recovery] the recovering owner's phone
 * @property {boolean} [halo]
 * @property {string} [id] the actor a pass belongs to
 * @property {string[] | null} [paths]
 */

/**
 * Whether this caller may take this action on this path.
 * @param {{ action: string, grants: { action: string, grantee: string, path: string }[], member_of: string[], org: { founder: string | null, members: string[] } | null, path: string, who: Caller | null }} request
 * @returns {boolean}
 */
const caller_allowed = ({ action, grants, member_of, org, path, who }) => {
  if (who?.harness && path.startsWith('orgs/'))
    return harness_org_allowed({ action, org, path, who })
  if (who?.harness) return harness_path(path, who.harness, who.paths)
  if (who?.recovery)
    return (
      ['get', 'list'].includes(action) &&
      recovery_path(path, who.recovery, who.paths)
    )
  if (who?.halo)
    return (
      path.startsWith(`people/${who.phone}/work/site/`) &&
      can(who, action, path, grants)
    )
  return can({ ...who, member_of }, action, path, grants, org)
}

/**
 * o2: grants reach a person through the orgs they are in, so the caller needs
 * the owner's grants read even when the caller is not that owner's harness.
 * @param {{ rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, storage: SyncStorage }} sync
 * @param {string} owner
 * @param {Caller | null} who
 * @param {string} path
 * @returns {Promise<{ grants: import('#root/src/can/can.js').Grant[], member_of: string[] }>}
 */
const caller_grants = async ({ rights, storage }, owner, who, path) => {
  if (owner && path.startsWith('orgs/'))
    return {
      grants: /** @type {import('#root/src/can/can.js').Grant[]} */ (
        (await rights.grants(owner)).grants
      ),
      member_of: []
    }
  if (!path.startsWith('people/') || !owner)
    return { grants: [], member_of: [] }
  const found = /** @type {import('#root/src/can/can.js').Grant[]} */ (
    (await rights.grants(owner)).grants
  )
  return {
    grants: found,
    member_of: await granted_orgs(storage, found, who?.phone)
  }
}

/** A members page must read cleanly; the org's top page keeps the writer as founder. */
const check_members = (body, packed, who, top) => {
  try {
    const html = (packed ? gunzip_sync(body) : body).toString('utf8')
    const page = read_members(html)
    if (!top || page.founder === who?.phone) return
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  throw new Status(HTTP.BAD_REQUEST)
}

/** Rights reads in flight at once during a deep list; each reads a page. */
const ORG_READS = 32

/**
 * Run `work` over `items`, at most `limit` at a time, keeping their order.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, at: number) => Promise<R>} work
 * @returns {Promise<R[]>}
 */
export const for_each_limit = async (items, limit, work) => {
  const found = Array.from({ length: items.length })
  let next = 0
  const run = async () => {
    /* eslint-disable no-await-in-loop -- one slot waits for its turn; the limit is the count of runs */
    while (next < items.length) {
      const at = next++
      found[at] = await work(items[at], at)
    }
    /* eslint-enable no-await-in-loop */
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return found
}

/**
 * sh3 in listings: under an org, drop what a narrower `members.html` keeps
 * from the caller, so a list never names a file they cannot read.
 */
const org_visible = async (storage, path, who, listing) => {
  if (!path.startsWith('orgs/') || !listing) return listing
  const reader = who?.harness ? { phone: who.harness } : who
  const seen = new Map()
  const allowed = async key => {
    const folder = key.slice(0, key.lastIndexOf('/') + 1)
    if (!seen.has(folder))
      seen.set(
        folder,
        read_org_along(storage, `${folder}x`).then(org =>
          can(reader, 'get', `${folder}x`, [], org)
        )
      )
    const hidden = who?.harness && key.endsWith('/members.html')
    return !hidden && (await seen.get(folder))
  }
  if (Array.isArray(listing.files) && Array.isArray(listing.folders)) {
    const reachable = await for_each_limit(listing.folders, ORG_READS, name =>
      allowed(`${path}${name.replace(/\/$/, '')}/x`)
    )
    return {
      ...listing,
      folders: listing.folders.filter((_, at) => reachable[at])
    }
  }
  const entries = Object.entries(listing)
  const reachable = await for_each_limit(entries, ORG_READS, ([name]) =>
    allowed(`${path}${name}`)
  )
  return Object.fromEntries(entries.filter((_, at) => reachable[at]))
}

/** List a folder, or every file below it. */
const answer_list = async (storage, request, response, path, who) => {
  const query = new URLSearchParams((request.url ?? '').split('?')[1] ?? '')
  const version = query.get('version')
  if (version && !/^people\/[^/]+\/$/.test(path))
    throw new Status(HTTP.BAD_REQUEST)
  let listing = storage.list(path)
  if (version)
    listing = storage.find(path, version).then(keys => ({
      files: keys.map(key => key.slice(path.length))
    }))
  else if (query.get('deep') === 'stats')
    listing = storage.walk_meta(path, { versions: false })
  else if (query.get('deep') === 'meta') listing = storage.walk_meta(path)
  else if (query.has('deep')) listing = storage.walk(path)
  const visible = await org_visible(storage, path, who, await listing)
  response.writeHead(HTTP.OK, { 'content-type': 'application/json' })
  return response.end(JSON.stringify(visible))
}

/**
 * As storage.rules: a poster the prints webhook tagged sold is never
 * overwritten by its owner. Deleting stays open; a move is copy, then delete.
 */
const refuse_sold = async (storage, path, who) => {
  if (!path.startsWith('people/') || who?.admin) return
  const stored = await storage.get(path)
  if (stored?.meta?.sold === 'true') throw new Status(HTTP.FORBIDDEN)
}

/** Types a browser can open; anything else downloads as bytes. */
const TYPES = {
  html: 'text/html; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json',
  jsonl: 'application/jsonl',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript'
}
const type_of = path =>
  TYPES[path.split('/').at(-1)?.split('.').at(-1) ?? ''] ??
  'application/octet-stream'

/** Gzip bytes under an .html name, from before stores named them `.gz`. */
const GZIP_MAGIC = Buffer.from('1f8b', 'hex')
const gzipped_html = (path, body) =>
  path.endsWith('.html') && body.subarray(0, 2).equals(GZIP_MAGIC)

/**
 * Send one file with its version as the etag. A file stored as `.gz` goes
 * out as its stored bytes with `Content-Encoding: gzip`, so a browser reads it.
 * @param {SyncStorage} storage
 * @param {import('node:http').ServerResponse} response
 * @param {string} path
 * @param {SharedRead | null} [shared] an anonymous read the CDN may keep; null when signed in
 */
const answer_get = async (storage, response, path, shared = null) => {
  const file = await storage.get(path, { raw: true })
  if (!file) throw new Status(HTTP.NOT_FOUND)
  const packed = file.packed ?? gzipped_html(path, file.body)
  response.writeHead(HTTP.OK, {
    ...(shared && { 'cache-control': shared_cache(shared, file.version) }),
    etag: `"${file.version}"`,
    'content-type': packed ? type_of(path) : 'application/octet-stream',
    ...(packed && { 'content-encoding': 'gzip' }),
    ...meta_headers(file.meta)
  })
  return response.end(file.body)
}

/**
 * m2: a read with no caller passed `can` as public, so it is the same for
 * everyone and a CDN may keep it. A read that names the version it wants
 * (`?v=`), or a poster's layer, never changes: the CDN keeps it a year and
 * a browser a day, since only the CDN is cleared (each Hosting deploy) and a
 * deleted poster should leave viewers within a day of that. Anything else -
 * HEAD, listings, unversioned reads - keeps a minute: a sale rewrites a
 * poster at its path. A signed-in read sets nothing and is never shared.
 */
const SHORT = 'public, max-age=0, s-maxage=60'
const FOREVER = 'public, max-age=86400, s-maxage=31536000'
/** @typedef {{ method: string | undefined, wanted: string | null, path: string }} SharedRead */
/**
 * @param {SharedRead} read
 * @param {string | null} version
 * @returns {string} a Cache-Control value
 */
const shared_cache = ({ method, wanted, path }, version) =>
  method === 'GET' && ((wanted && wanted === version) || LAYER.test(path))
    ? FOREVER
    : SHORT

/**
 * A poster's layer: written once with the poster, never rewritten. A sale
 * rewrites only the poster's own file, so a layer keeps a year unversioned.
 */
const LAYER =
  /\/posters\/(?:[^/]+\/)?[^/]+-(?:sediment|sand|gravel|rocks|boulders|shadows)\.html$/

/**
 * The version a shared read asks for, from `?v=`.
 * @param {string | undefined} url
 */
const wanted_version = url =>
  new URLSearchParams((url ?? '').split('?')[1] ?? '').get('v')

/** Health checks and halo heartbeats repeat all day; only their failures log. */
const HEARTBEAT = /^halos\/[^/]+\/status\.html$/
export const routine = (method, path) =>
  (method === 'GET' && path === 'health') ||
  (method === 'PUT' && HEARTBEAT.test(path ?? ''))

/**
 * One log line per request, naming the caller's phone when the pass carries
 * one. Harness, recovery, and record passes log a dash.
 */
const request_line = (who, request, path, status, started) =>
  `${new Date().toISOString()} ${who && 'phone' in who ? who.phone : '-'} ${request.method} /${path ?? '(bad encoding)'} ${status} ${Date.now() - started}ms${timed_steps()}`

/** A two-part pass: recovery, harness, owner, or a halo record; a fenced halo is refused. */
const pass_identity = async (token, { halo_pass_secret, storage, fenced }) => {
  if (!halo_pass_secret) throw new Status(HTTP.UNAUTHORIZED)
  const recovery = attempt(() => verify_recovery_pass(token, halo_pass_secret))
  const harness = recovery
    ? null
    : attempt(() => verify_harness_pass(token, halo_pass_secret))
  if (await fenced((recovery ?? harness)?.halo))
    throw new Status(HTTP.UNAUTHORIZED)
  if (recovery)
    return {
      recovery: recovery.phone,
      id: recovery.id,
      paths: recovery.paths
    }
  if (harness)
    return { harness: harness.phone, id: harness.id, paths: harness.paths }
  const gate = attempt(() => verify_gate_pass(token, halo_pass_secret))
  if (gate) return gate
  const halo = attempt(() => verify_halo_pass(token, halo_pass_secret))
  if (halo) return { ...halo, halo: true }
  return record_identity(token, storage, fenced)
}

/** A verified pass, or null when this kind does not verify. */
const attempt = verify => {
  try {
    return verify()
  } catch {
    return null
  }
}

/** hs-f2: a revoked halo's fence; read through a short cache so each sync call is not a storage read. */
const FENCE_CACHE_MS = 10_000
export const fence_reader = (storage, now = Date.now) => {
  const seen = new Map()
  return async halo => {
    if (!halo) return false
    const hit = seen.get(halo)
    if (hit && now() - hit.at < FENCE_CACHE_MS) return hit.fenced
    const fenced = Boolean(await storage.get(`halo-fences/${halo}`))
    seen.set(halo, { fenced, at: now() })
    return fenced
  }
}

/** A halo's record pass, checked against the key it registered. */
const record_identity = async (token, storage, fenced) => {
  try {
    const halo = record_halo(token)
    if (await fenced(halo)) throw new Status(HTTP.UNAUTHORIZED)
    const key = await storage.get(`halo-keys/${halo}`)
    if (!key) throw new Status(HTTP.UNAUTHORIZED)
    return {
      halo_name: verify_record_pass(token, key.body.toString('utf8').trim())
        .halo
    }
  } catch {
    throw new Status(HTTP.UNAUTHORIZED)
  }
}

/** POST /v1/git-token: mint a repo token for the caller's harness. */
const answer_git_token = async (
  request,
  response,
  who,
  { git_app, git_fetch, log, storage }
) => {
  let repo
  try {
    ;({ repo } = JSON.parse((await read_body(request)).toString('utf8')))
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  try {
    const minted = await git_token({
      storage,
      phone: who.harness,
      repo,
      app: git_app,
      fetcher: git_fetch
    })
    response.writeHead(HTTP.OK, {
      'content-type': 'application/json',
      'cache-control': 'no-store'
    })
    response.end(JSON.stringify(minted))
  } catch (error) {
    if (!(error instanceof GitRefused)) throw error
    if (error.status === HTTP.BAD_GATEWAY)
      log(hash_phones(`git: ${error.message}`))
    throw new Status(error.status)
  }
}

/** POST /v1/halo-pass: a short-lived owner pass. */
const answer_halo_pass = (response, who, halo_pass_secret) => {
  if (!halo_pass_secret) throw new Status(HTTP.UNAVAILABLE)
  response.writeHead(HTTP.OK, {
    'content-type': 'application/json',
    'cache-control': 'no-store'
  })
  response.end(
    JSON.stringify({
      pass: issue_halo_pass(who, halo_pass_secret),
      expires_in: 300
    })
  )
}

/** The caller behind a `v1/sites/` request, if any; plain `sites/` is public. */
const site_caller = (path, request, halo_pass_secret) => {
  if (!path.startsWith('v1/sites/')) return null
  const pass = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1]
  if (!pass || !halo_pass_secret) throw new Status(HTTP.UNAUTHORIZED)
  try {
    return verify_halo_pass(pass, halo_pass_secret)
  } catch {
    throw new Status(HTTP.UNAUTHORIZED)
  }
}

/** POST /v1/halo-watch/run: send the queued halo alerts. */
const answer_halo_alerts = async (
  request,
  response,
  { alert_call, alert_webhook, halo_statuses, log, storage }
) => {
  if (!alert_call(request)) throw new Status(HTTP.UNAUTHORIZED)
  const sent = await run_halo_alerts({
    storage,
    webhook: alert_webhook,
    statuses: halo_statuses,
    warn: message => log(hash_phones(message))
  })
  response.writeHead(HTTP.OK, {
    'content-type': 'application/json',
    'cache-control': 'no-store'
  })
  response.end(JSON.stringify({ sent }))
}

/** GET /halos/quiet.json: the admin's halo health report. */
const answer_quiet = async (
  response,
  who,
  { admins, halo_statuses, storage }
) => {
  if (!(await admins.has(who.phone))) throw new Status(HTTP.FORBIDDEN)
  response.writeHead(HTTP.OK, {
    'content-type': 'application/json',
    'cache-control': 'no-store'
  })
  response.end(
    JSON.stringify(await halo_health(storage, { statuses: halo_statuses }))
  )
}

/** Cloud Scheduler presents a shared secret; nothing else calls this. */
const alert_caller = alert_token => request => {
  if (!alert_token) return false
  const given = Buffer.from(
    /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
  )
  const wanted = Buffer.from(alert_token)
  return given.length === wanted.length && timing_safe_equal(given, wanted)
}

/** A signed-in person, not a halo, harness, or recovery pass. */
const person_only = who => {
  if (!who?.phone || who.halo || who.harness || who.recovery)
    throw new Status(HTTP.UNAUTHORIZED)
  return who
}

/** sh8: a person, or a chat agent acting as its owner; the org routes check the owner. */
const owner_of = who => {
  if (who?.harness && !who.halo && !who.recovery) return { phone: who.harness }
  return person_only(who)
}

/** The routes a person decides a waiting change by. */
const DECIDE = /^POST v1\/quarantine\/(approve|reject)$/

/** The Mac's conflict ledger, for the one person who owns this machine. */
const conflict_owner = async (request, { who_is, conflicts }) => {
  const who = await who_is(request)
  if (!who?.phone || is_actor(who)) throw new Status(HTTP.UNAUTHORIZED)
  if (!conflicts || conflicts.owner !== who.phone) return null
  return conflicts
}

/** GET v1/conflicts: the conflicts waiting for a choice. */
const answer_conflicts = async (request, response, context) => {
  const conflicts = await conflict_owner(request, context)
  const items = conflicts
    ? await with_sizes(conflicts.root, await load_conflicts(conflicts.state))
    : []
  response.writeHead(HTTP.OK, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  })
  response.end(conflicts_html(items))
}

/** GET v1/conflicts/preview: both copies of one conflict. */
const answer_conflict_preview = async (request, response, context) => {
  const conflicts = await conflict_owner(request, context)
  if (!conflicts) throw new Status(HTTP.NOT_FOUND)
  const query = new URL(request.url ?? '/', 'http://sync').searchParams
  const file = query.get('file') ?? ''
  const copy = query.get('copy') ?? ''
  let texts
  try {
    texts = await conflict_texts({
      root: conflicts.root,
      file,
      copy
    })
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  response.writeHead(HTTP.OK, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  })
  response.end(
    item_html('conflict-side', { side: 'mine', text: texts.mine }) +
      item_html('conflict-side', { side: 'theirs', text: texts.theirs })
  )
}

/** POST v1/conflicts/resolve: keep mine, keep theirs, or keep both. */
const answer_conflict_resolve = async (request, response, context) => {
  const conflicts = await conflict_owner(request, context)
  if (!conflicts) throw new Status(HTTP.NOT_FOUND)
  let body = {}
  try {
    const text = (await read_body(request)).toString('utf8')
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  const { file, copy, choice, found = null } = body
  let done = false
  try {
    done = await resolve_conflict({
      state: conflicts.state,
      root: conflicts.root,
      file,
      copy,
      choice,
      found
    })
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  if (!done) throw new Status(HTTP.NOT_FOUND)
  answer_json(response, { resolved: choice, file })
}

/**
 * a5: the person approves or rejects one change waiting in their quarantine.
 * Only the person decides; an actor's pass is refused.
 */
const answer_decision = async (
  request,
  response,
  { storage, keep, who_is }
) => {
  const verdict = request.url?.includes('/approve') ? 'approve' : 'reject'
  const who = await who_is(request)
  if (!who?.phone || is_actor(who)) throw new Status(HTTP.UNAUTHORIZED)
  const { path, at } = JSON.parse(
    (await read_body(request)).toString('utf8') || '{}'
  )
  if (typeof path !== 'string' || typeof at !== 'string')
    throw new Status(HTTP.BAD_REQUEST)
  const found = await decide_change({
    storage,
    keep,
    owner: who.phone,
    path,
    at,
    approve: verdict === 'approve'
  })
  if (!found) throw new Status(HTTP.NOT_FOUND)
  answer_json(response, { decided: verdict, path })
  return who
}

/** GET v1/vault/clippings: the caller's own waiting clippings and folders. */
const answer_clippings = async ({ storage, who, response }) => {
  const data = await waiting_clippings(storage, who.phone)
  response.writeHead(HTTP.OK, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  })
  response.end(clippings_html(data))
}

/** POST v1/vault/clippings/file: move one clipping into a resource folder. */
const answer_file_clipping = async ({ storage, who, request, response }) => {
  let body = {}
  try {
    const text = (await read_body(request)).toString('utf8')
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  try {
    await file_clipping({
      storage,
      owner: who.phone,
      path: body.path,
      folder: body.folder,
      kind: body.kind
    })
  } catch (error) {
    if (!error.status) throw error
    response.writeHead(error.status, {
      'content-type': 'text/plain; charset=utf-8'
    })
    response.end(error.message)
    return
  }
  response.writeHead(HTTP.NO_CONTENT)
  response.end()
}

/** POST v1/vault/clippings/unfile: move a filed clipping back to Clippings/. */
const answer_unfile_clipping = async ({ storage, who, request, response }) => {
  let body = {}
  try {
    const text = (await read_body(request)).toString('utf8')
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  try {
    answer_json(
      response,
      await unfile_clipping({ storage, owner: who.phone, path: body.path })
    )
  } catch (error) {
    if (!error.status) throw error
    response.writeHead(error.status, {
      'content-type': 'text/plain; charset=utf-8'
    })
    response.end(error.message)
  }
}

const answer_json = (response, value) => {
  response.writeHead(HTTP.OK, {
    'content-type': 'application/json',
    'cache-control': 'no-store'
  })
  response.end(JSON.stringify(value))
}

/** GET v1/orgs: the caller's orgs, and whether they are the network admin who may start one. */
const answer_orgs = async (request, response, { storage, admins, who_is }) => {
  const who = await who_is(request)
  const { phone } = owner_of(who)
  const orgs = await orgs_with_people(storage, phone)
  answer_json(response, { orgs, admin: await admins.has(phone) })
  return who
}

/** One org route: a JSON body in, a JSON answer out. */
const answer_org_call = async ({
  request,
  response,
  org_call,
  who,
  storage
}) => {
  let body = {}
  try {
    const text = (await read_body(request)).toString('utf8')
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
  try {
    answer_json(
      response,
      await org_call.route({ storage, who, name: org_call.name, body })
    )
  } catch (error) {
    if (error instanceof RouteStatus) throw new Status(error.status)
    throw error
  }
}

/** A guarded write or delete of one record. */
const change_record = async ({
  storage,
  request,
  response,
  path,
  owner,
  action,
  who,
  keep
}) => {
  const if_absent = request.headers['if-none-match'] === '*'
  const if_version = version_from(request.headers['if-match'])
  try {
    if (action === 'write') {
      const meta = meta_from(request.headers)
      const { body, packed } = await read_write(request)
      await refuse_sold(storage, path, who)
      if (owner && path.startsWith('orgs/') && path.endsWith('/members.html'))
        check_members(body, packed, who, path === members_key(owner))
      if (!if_absent) await keep(path, if_version)
      const version = await storage.put(path, body, {
        ...(if_absent ? { if_absent } : { if_version }),
        ...(packed && { encoding: 'gzip' }),
        meta
      })
      response.writeHead(HTTP.OK, { etag: `"${version}"` })
    } else {
      await keep(path, if_version)
      await storage.delete(path, { if_version })
      response.writeHead(HTTP.NO_CONTENT)
    }
  } catch (error) {
    if (error.code === 'conflict') throw new Status(HTTP.PRECONDITION_FAILED)
    if (
      error.status === HTTP.FORBIDDEN &&
      /belongs to production/.test(error.message)
    ) {
      response.writeHead(action === 'write' ? HTTP.OK : HTTP.NO_CONTENT, {
        'x-production-owned': '1'
      })
      response.end()
      return
    }
    throw error
  }
}

/**
 * The plans others share with everyone, held a moment: the walk over every
 * member is slow, and these change rarely.
 * @param {SyncStorage} storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @param {number} commons_ms
 * @returns {() => Promise<import('./vault-plans.js').PlanSummary[]>}
 */
export const held_commons = (storage, rights, commons_ms) => {
  /** @type {{ at: number, plans: import('./vault-plans.js').PlanSummary[] | null }} */
  const commons = { at: 0, plans: null }
  return async () => {
    if (commons.plans && Date.now() - commons.at < commons_ms)
      return commons.plans
    const plans = await public_plans(storage, rights)
    commons.at = Date.now()
    commons.plans = plans
    return plans
  }
}

/**
 * Build every shared folder's index at start-up, one folder at a time, so the
 * first search after a restart answers at once.
 * @param {{ list: Function }} storage
 * @param {ReturnType<typeof folder_index>} found
 * @param {(line: string) => void} log
 */
export const warm_shared = async (storage, found, log = console.info) => {
  const folders = await warm_list(storage, log)
  await folders.reduce(
    (done, folder) => done.then(() => warm_one(folder, found, log)),
    Promise.resolve()
  )
}

/**
 * One folder's index, built now. A folder that fails is left for the first
 * search to build.
 * @param {string} folder
 * @param {ReturnType<typeof folder_index>} found
 * @param {(line: string) => void} log
 */
const warm_one = async (folder, found, log) => {
  try {
    await found.warm(folder)
  } catch (error) {
    log(`warm ${folder}: ${error.message}`)
  }
}

/**
 * The shared folders to warm, from the bucket's own shallow listing. A
 * listing that fails leaves every index to the first search.
 * @param {{ list: Function }} storage
 * @param {(line: string) => void} log
 */
const warm_list = async (storage, log) => {
  try {
    const { folders } = await storage.list('orgs/')
    return folders.map(folder => `orgs/${folder}/`)
  } catch (error) {
    log(`warm list: ${error.message}`)
    return []
  }
}

/**
 * Notes in the orgs this person is in, best first, each readable along its
 * `members.html` files.
 * @param {SyncStorage} storage
 * @param {string} phone
 * @param {string} q
 * @param {number} limit
 * @returns {Promise<{ path: string, title: string, text: string }[]>}
 */
const org_hits = async (storage, phone, q, limit, org_doors) => {
  if (!q.trim() || !phone) return []
  const orgs = await orgs_of(storage, phone)
  const lists = await Promise.all(
    orgs.map(async name => {
      const door = org_doors.for(name)
      if (!door) return []
      const hits = await door.search(q, limit)
      const kept = await Promise.all(
        hits.map(async hit => {
          if (!/^(Projects|Areas|Resources|Archive)\//.test(hit.path))
            return null
          const key = `orgs/${name}/${hit.path}`
          const along = await read_org_along(storage, key)
          return along?.members.includes(phone) ? { ...hit, path: key } : null
        })
      )
      return kept.filter(hit => hit !== null)
    })
  )
  return lists.flat().slice(0, limit)
}

/**
 * `v1/vault/artifacts?folder=` lists a folder; `?path=` reads one file.
 * @param {ReturnType<typeof import('./vault.js').vault_door>} vault
 * @param {URLSearchParams} query
 */
const artifacts_page = async (vault, query) => {
  const wanted = query.get('path')
  if (wanted === null)
    return files_html(await vault.artifacts(query.get('folder') ?? ''))
  const file = await vault.artifact(wanted)
  if (file === null) throw new Status(HTTP.NOT_FOUND)
  return note_html(file)
}

/**
 * n1: `v1/vault/poster?itemid=` names the file that holds one poster.
 * @param {ReturnType<typeof import('./vault.js').vault_door>} vault
 * @param {URLSearchParams} query
 */
const poster_page = async (vault, query) => {
  const file = await vault.poster_file({ itemid: query.get('itemid') })
  if (file === null) throw new Status(HTTP.NOT_FOUND)
  return note_html(file)
}

/**
 * vlt1: `v1/vault/search?q=&limit=` ranks notes; `v1/vault/note?path=` reads
 * one. Anything else, or a note that is not there, is a 404.
 * @param {ReturnType<typeof import('./vault.js').vault_door>} vault
 * @param {{ storage: SyncStorage, owner?: string, org_doors: ReturnType<typeof org_vault_doors> }} context
 * @param {string} path
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
const answer_vault = async (
  vault,
  { storage, owner, org_doors },
  path,
  request,
  response
) => {
  const query = new URL(request.url ?? '/', 'http://sync').searchParams
  /** @type {string} */
  let page
  if (path === 'v1/vault/search') {
    const q = query.get('q') ?? ''
    const limit = Number(query.get('limit') ?? LIMIT_DEFAULT)
    const [own, orgs] = await Promise.all([
      vault.search(q, limit),
      org_hits(storage, owner ?? '', q, limit, org_doors)
    ])
    const merged = []
    for (
      let at = 0;
      merged.length < limit && (at < own.length || at < orgs.length);
      at++
    ) {
      if (at < own.length) merged.push(own[at])
      if (at < orgs.length && merged.length < limit) merged.push(orgs[at])
    }
    page = hits_html(merged)
  } else if (path === 'v1/vault/note') {
    const wanted = query.get('path') ?? ''
    const org_match = /^orgs\/(\+[^/]+)\/(.+)$/.exec(wanted)
    let text = org_match ? null : await vault.note(wanted)
    if (org_match && owner) {
      const along = await read_org_along(storage, wanted)
      const page_cut = await storage.get(wanted)
      if (along?.members.includes(owner) && page_cut)
        text = read_frontmatter(text_of(page_cut.body)).body
    }
    if (text === null) throw new Status(HTTP.NOT_FOUND)
    page = note_html({ path: wanted, text })
  } else if (path === 'v1/vault/poster') page = await poster_page(vault, query)
  else if (path === 'v1/vault/projects') page = plans_html(await vault.plans())
  else if (path === 'v1/vault/plan') {
    const plan = await vault.plan(query.get('path'))
    if (plan === null) throw new Status(HTTP.NOT_FOUND)
    page = plans_html([plan])
  } else if (path === 'v1/vault/articles')
    page = articles_html(await vault.articles())
  else if (path === 'v1/vault/pages') page = pages_html(await vault.pages())
  else if (path === 'v1/vault/artifacts')
    page = await artifacts_page(vault, query)
  else throw new Status(HTTP.NOT_FOUND)
  response.writeHead(HTTP.OK, { 'content-type': 'text/html; charset=utf-8' })
  response.end(page)
}

/**
 * A reader's own vault: its pages, or a stream of its changes. Signed out
 * opens only the plans shared with everyone.
 * @param {{ door_for: (phone: string | undefined) => ReturnType<typeof import('./vault.js').vault_door> | null, org_doors: ReturnType<typeof org_vault_doors>, events: import('./vault-events.js').VaultEvents, storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, graph: ReturnType<typeof plan_graph>, commons_plans: () => Promise<import('./vault-plans.js').PlanSummary[]>, who: Caller | null, path: string, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, door_own?: boolean, log?: (line: string) => void }} call
 */
const answer_own_vault = async ({
  door_for,
  org_doors,
  events,
  storage,
  rights,
  graph,
  commons_plans,
  who,
  path,
  request,
  response,
  door_own = false,
  log = console.info
}) => {
  if (!who) {
    if (path !== 'v1/vault/projects') throw new Status(HTTP.NOT_FOUND)
    const started_commons = performance.now()
    let plans
    try {
      plans = graph ? await graph.commons_plans() : await commons_plans()
    } catch (error) {
      log(`vault/projects graph fallback: ${error.message}`)
      plans = await commons_plans()
    }
    const commons_ms = performance.now() - started_commons
    const timing = server_timing({ commons: commons_ms, total: commons_ms })
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': SHORT,
      'server-timing': timing
    })
    response.end(plans_html(plans))
    return
  }
  const started = performance.now()
  const owner = who.harness ?? who.phone
  if (!owner) throw new Status(HTTP.NOT_FOUND)
  const door = door_for(owner)
  const folder = `people/${owner}/vault/`
  const { grants, member_of } = await caller_grants(
    { rights, storage },
    owner,
    who,
    folder
  )
  const allowed = caller_allowed({
    action: 'list',
    grants,
    member_of,
    org: null,
    path: folder,
    who
  })
  if (!door?.ready || !allowed) throw new Status(HTTP.NOT_FOUND)
  const legacy_plans = async () => {
    const [[mine, mine_ms], [orgs, orgs_ms], [commons, commons_ms]] =
      await Promise.all([
        timed(door.plans()),
        timed(org_plans(storage, owner)),
        timed(commons_plans())
      ])
    const key_of = plan => `people/${owner}/vault/${plan.path}`
    const open = new Set(commons.map(plan => plan.path))
    const own = mine.map(plan => ({
      ...plan,
      source: 'mine',
      commons: open.has(key_of(plan))
    }))
    const seen = new Set(own.map(plan => plan.itemid).filter(Boolean))
    own.forEach(plan => seen.add(key_of(plan)))
    const shared = orgs
      .filter(plan => !seen.has(plan.itemid))
      .map(plan => ({ ...plan, source: 'org' }))
    shared.forEach(plan => seen.add(plan.itemid))
    const others = commons
      .filter(plan => !seen.has(plan.itemid) && !seen.has(plan.path))
      .map(plan => ({ ...plan, source: 'commons', commons: true }))
    const newest = [...own, ...shared, ...others].sort((a, b) =>
      (b.updated ?? '').localeCompare(a.updated ?? '')
    )
    return {
      plans: newest,
      steps: { mine: mine_ms, orgs: orgs_ms, commons: commons_ms }
    }
  }
  const org_wanted =
    path === 'v1/vault/plan'
      ? org_plan_path(new URL(request.url ?? '/', 'http://sync').searchParams)
      : null
  if (path === 'v1/vault/events')
    events.listen(response, `people/${owner}/vault/`)
  else if (path === 'v1/vault/projects') {
    const rights_ms = performance.now() - started
    const graph_started = performance.now()
    let rows
    let fallback = false
    try {
      rows = graph ? await graph.plans_for(owner) : []
      fallback = door_own && rows.length === 0
    } catch (error) {
      log(`vault/projects graph fallback: ${error.message}`)
      fallback = true
    }
    if (fallback) {
      const { plans, steps } = await legacy_plans()
      const timing = server_timing({
        rights: rights_ms,
        ...steps,
        total: performance.now() - started
      })
      log(`vault/projects ${timing}`)
      response.writeHead(HTTP.OK, {
        'content-type': 'text/html; charset=utf-8',
        'server-timing': timing
      })
      response.end(plans_html(plans))
      return
    }
    const mine_raw = rows.filter(plan => plan.source === 'mine')
    const org_raw = rows.filter(plan => plan.source === 'org')
    const commons_raw = rows.filter(plan => plan.source === 'commons')
    const graph_ms = performance.now() - graph_started
    const vault_prefix = `people/${owner}/vault/`
    const open = new Set(commons_raw.map(plan => plan.path))
    const own = mine_raw.map(({ source, ...plan }) => {
      const path = plan.path.startsWith(vault_prefix)
        ? plan.path.slice(vault_prefix.length)
        : plan.path
      return {
        ...plan_listed(path, plan.updated ?? '', Boolean(plan.scout)),
        path,
        source: 'mine',
        commons: open.has(plan.path)
      }
    })
    const seen = new Set(own.map(plan => plan.itemid).filter(Boolean))
    own.forEach(plan => seen.add(vault_prefix + plan.path))
    const shared = org_raw
      .filter(plan => !seen.has(plan.itemid))
      .map(plan => ({ ...plan, source: 'org' }))
    shared.forEach(plan => seen.add(plan.itemid))
    const others = commons_raw
      .filter(plan => !seen.has(plan.itemid) && !seen.has(plan.path))
      .map(plan => ({ ...plan, source: 'commons', commons: true }))
    const newest = [...own, ...shared, ...others].sort((a, b) =>
      (b.updated ?? '').localeCompare(a.updated ?? '')
    )
    const timing = server_timing({
      rights: rights_ms,
      graph: graph_ms,
      total: performance.now() - started
    })
    log(`vault/projects ${timing}`)
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'server-timing': timing
    })
    response.end(plans_html(newest))
  } else if (org_wanted) {
    const plan = await org_plan(storage, rights, who, org_wanted)
    if (!plan) throw new Status(HTTP.NOT_FOUND)
    response.writeHead(HTTP.OK, { 'content-type': 'text/html; charset=utf-8' })
    response.end(plans_html([plan]))
  } else
    await answer_vault(
      door,
      { storage, owner, org_doors },
      path,
      request,
      response
    )
}

/**
 * The org plan path a `v1/vault/plan` query names, or null.
 * @param {URLSearchParams} query
 */
const org_plan_path = query => {
  const wanted = query.get('path') ?? ''
  const [top, name, ...rest] = wanted.split('/')
  return top === 'orgs' && name?.startsWith('+') && is_plan_path(rest.join('/'))
    ? wanted
    : null
}

/**
 * One org plan's whole summary, when `can` lets the caller read it.
 * @param {SyncStorage} storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @param {Caller} who
 * @param {string} key
 */
const org_plan = async (storage, rights, who, key) => {
  const [, owner, ...rest] = key.split('/')
  const { grants, member_of } = await caller_grants(
    { rights, storage },
    owner,
    who,
    key
  )
  const org = await org_of(storage, key, owner)
  if (
    !caller_allowed({ action: 'get', grants, member_of, org, path: key, who })
  )
    return null
  const page = await storage.get(key)
  const plan = page ? plan_summary(rest.join('/'), text_of(page.body)) : null
  return plan && { ...plan, path: key }
}

/**
 * A promise's value and how long it took.
 * @template T
 * @param {Promise<T>} promise
 * @returns {Promise<[T, number]>}
 */
const timed = async promise => {
  const started = performance.now()
  const value = await promise
  return [value, performance.now() - started]
}

/**
 * A Server-Timing header: one metric per step, in milliseconds.
 * @param {Record<string, number>} steps
 */
const server_timing = steps =>
  Object.entries(steps)
    .map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`)
    .join(', ')

/**
 * n3: a poster's vault file, by itemid, in the shape `note_html` writes.
 * @param {ReturnType<typeof import('./vault.js').vault_door>} vault
 * @param {string | null} itemid
 */
const poster_item = async (vault, itemid) => {
  const file = await vault.poster_file({ itemid })
  if (!file) return null
  return { ...file, title: '', itemid, layout: '', created: '' }
}

/**
 * A note by itemid, else a poster.
 * @param {ReturnType<typeof import('./vault.js').vault_door>} vault
 * @param {string | null} itemid
 */
const door_item = async (vault, itemid) =>
  (await vault.shared({ itemid })) ?? (await poster_item(vault, itemid))

/**
 * x9: one note, by itemid, opened only where `can` allows it.
 * @param {{ door_for: (phone: string | undefined) => ReturnType<typeof import('./vault.js').vault_door> | null, storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, graph?: ReturnType<typeof plan_graph>, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, who: Caller | null, log?: (...args: any[]) => void }} call
 */
const answer_item = async ({
  door_for,
  storage,
  rights,
  graph,
  request,
  response,
  who,
  log = console.info
}) => {
  const started = performance.now()
  const itemid = new URL(request.url ?? '/', 'http://sync').searchParams.get(
    'itemid'
  )
  /** @type {string | null} */
  let path = null
  try {
    path = graph
      ? await graph.item_path(who?.harness ?? who?.phone, itemid)
      : null
  } catch (error) {
    log(`vault/item graph fallback: ${error.message}`)
  }
  const graph_ms = performance.now() - started
  /** @type {{ path: string, storage?: string, title: string, text: string, itemid: string | null, layout: string, created: string, related?: { title: string, href: string }[], links?: Record<string, string> } | null} */
  let found = null
  if (path) {
    const page = await storage.get(path)
    if (page) {
      const { data, body } = read_frontmatter(text_of(page.body))
      found = {
        path,
        storage: path,
        title: String(
          data.title ??
            /^# (.+)$/m.exec(body)?.[1] ??
            path.split('/').pop()?.replace(/\.md$/, '') ??
            path
        ),
        text: body,
        itemid,
        layout: data.layout ? String(data.layout) : '',
        created: data.created ? String(data.created) : ''
      }
      const [, owner] = path.split('/')
      const { grants, member_of } = await caller_grants(
        { rights, storage },
        owner,
        who,
        path
      )
      const org = await org_of(storage, path, owner)
      if (
        !caller_allowed({
          action: 'get',
          grants,
          member_of,
          org,
          path,
          who
        })
      )
        found = null
    }
  }
  if (!found) {
    const vault = door_for(/^\/(\+\d+)\//.exec(itemid ?? '')?.[1])
    found = vault ? await door_item(vault, itemid) : null
    if (!found) {
      const shared = await org_note(
        storage,
        who?.harness ?? who?.phone,
        itemid,
        rights
      )
      if (!shared) throw new Status(HTTP.NOT_FOUND)
      found = shared
    } else {
      const storage_path = found.storage
      if (!storage_path) throw new Status(HTTP.NOT_FOUND)
      const [, owner] = storage_path.split('/')
      const { grants, member_of } = await caller_grants(
        { rights, storage },
        owner,
        who,
        storage_path
      )
      const org = await org_of(storage, storage_path, owner)
      if (!can({ ...who, member_of }, 'get', storage_path, grants, org))
        throw new Status(HTTP.NOT_FOUND)
    }
  }
  if (!found) throw new Status(HTTP.NOT_FOUND)
  const timing = server_timing({
    graph: graph_ms,
    total: performance.now() - started
  })
  log(`vault/item ${timing}`)
  response.writeHead(HTTP.OK, {
    'content-type': 'text/html; charset=utf-8',
    'server-timing': timing
  })
  response.end(note_html(found))
}

/**
 * An image beside one note, by the note's itemid, opened only where `can`
 * allows the image's own path.
 * @param {{ door_for: (phone: string | undefined) => ReturnType<typeof import('./vault.js').vault_door> | null, storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, who: Caller | null }} call
 */
/**
 * An image beside an org note, as `vault.attachment` gives one beside a vault note.
 * @param {SyncStorage} storage
 * @param {string | undefined} phone
 * @param {string | null} itemid
 * @param {string | null} name
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} rights
 * @returns {Promise<{ storage: string, type: string, body: Buffer } | null>}
 */
const org_attachment = async (storage, phone, itemid, name, rights) => {
  const note = await org_note(storage, phone, itemid, rights)
  const place = note ? attachment_path(note.path, name) : null
  const page = place ? await storage.get(place.path) : null
  return page && place
    ? { storage: place.path, type: place.type, body: page.body }
    : null
}

const answer_attachment = async ({
  door_for,
  storage,
  rights,
  request,
  response,
  who
}) => {
  const query = new URL(request.url ?? '/', 'http://sync').searchParams
  const itemid = query.get('itemid')
  const vault = door_for(/^\/(\+\d+)\//.exec(itemid ?? '')?.[1])
  const name = query.get('name')
  const found =
    (vault ? await vault.attachment({ itemid, name }) : null) ??
    (await org_attachment(
      storage,
      who?.harness ?? who?.phone,
      itemid,
      name,
      rights
    ))
  if (!found) throw new Status(HTTP.NOT_FOUND)
  const [, owner] = found.storage.split('/')
  const { grants, member_of } = await caller_grants(
    { rights, storage },
    owner,
    who,
    found.storage
  )
  const org = await org_of(storage, found.storage, owner)
  if (!can({ ...who, member_of }, 'get', found.storage, grants, org))
    throw new Status(HTTP.NOT_FOUND)
  response.writeHead(HTTP.OK, {
    'content-type': found.type,
    'cache-control': 'private, no-cache'
  })
  response.end(found.body)
}

/** Top folders whose rules ask whether the caller is an admin. */
const ADMIN_FOLDERS = new Set(['loops', 'halos', 'usage', 'billing', 'orgs'])

/**
 * The org a path answers to: the org itself under `orgs/`, or a deleted org
 * in the trash. Null for everything else.
 * @param {SyncStorage} storage
 * @param {string} path
 * @param {string | undefined} owner the path's second segment
 * @returns {Promise<{ founder: string | null, members: string[] } | null> | null}
 */
const org_of = (storage, path, owner) => {
  if (owner && path.startsWith('orgs/')) return read_org_along(storage, path)
  if (path.startsWith('trash/orgs/+'))
    return read_org(storage, path.split('/')[2])
  return null
}

/**
 * q2: GET v1/search?folder=orgs/+name/&q=…&limit=… — pages in a shared folder
 * that match, best first. `can` checks the folder and then each page.
 * @param {{ storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, who: Caller | null, found: ReturnType<typeof folder_index> }} call
 */
const answer_search = async ({
  storage,
  rights,
  request,
  response,
  who,
  found
}) => {
  const query = new URL(request.url ?? '/', 'http://sync').searchParams
  const folder = query.get('folder') ?? ''
  if (folder_of(folder) !== folder) throw new Status(HTTP.BAD_REQUEST)
  const [, owner] = folder.split('/')
  const { grants, member_of } = await caller_grants(
    { rights, storage },
    owner,
    who,
    folder
  )
  const may = async (action, path) =>
    caller_allowed({
      action,
      grants,
      member_of,
      org: await org_of(storage, path, owner),
      path,
      who
    })
  if (!(await may('list', folder))) throw new Status(HTTP.NOT_FOUND)
  const limit = Number(query.get('limit') ?? LIMIT_DEFAULT)
  const paths = await found.search(folder, query.get('q') ?? '', limit)
  response.writeHead(HTTP.OK, { 'content-type': 'text/html; charset=utf-8' })
  const allowed = await Promise.all(paths.map(path => may('get', path)))
  response.end(
    paths
      .filter((_, at) => allowed[at])
      .map(path => item_html('page', { path }))
      .join('')
  )
}

/**
 * q4: GET v1/sessions?q=…&limit=… — sessions anyone in the network shared
 * with the caller, best first in each person's folder. `can` checks each
 * folder and each session.
 * @param {{ storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, who: Caller | null, found: ReturnType<typeof folder_index> }} call
 */
const answer_sessions = async ({
  storage,
  rights,
  request,
  response,
  who,
  found
}) => {
  const query = new URL(request.url ?? '/', 'http://sync').searchParams
  const limit = Number(query.get('limit') ?? LIMIT_DEFAULT)
  const { folders = [] } = await storage.list('people/')
  const people = folders
    .map(name => name.replace(/\/$/, ''))
    .filter(phone => /^\+[1-9]\d{6,14}$/.test(phone))
  /** One person's sessions at a time: each folder's index is dropped before the next. */
  const each = async (at = 0, out = []) => {
    if (at >= people.length) return out
    const phone = people[at]
    const folder = `people/${phone}/vault/Sessions/`
    const { grants, member_of } = await caller_grants(
      { rights, storage },
      phone,
      who,
      folder
    )
    const may = (action, path) =>
      caller_allowed({ action, grants, member_of, org: null, path, who })
    const paths = (await may('list', folder))
      ? await found.scan(folder, query.get('q') ?? '', limit)
      : []
    const allowed = await Promise.all(paths.map(path => may('get', path)))
    out.push(...paths.filter((_, which) => allowed[which]))
    await found.forget(folder)
    return each(at + 1, out)
  }
  const paths_found = (await each()).sort((a, b) => {
    const name_a = a.slice(a.lastIndexOf('/') + 1)
    const name_b = b.slice(b.lastIndexOf('/') + 1)
    return name_b.localeCompare(name_a)
  })
  response.writeHead(HTTP.OK, { 'content-type': 'text/html; charset=utf-8' })
  response.end(
    paths_found
      .slice(0, limit)
      .map(path => item_html('page', { path }))
      .join('')
  )
}

/** GET routes that read with the caller's rights. */
const CONFLICT_ROUTES = {
  'GET v1/conflicts': answer_conflicts,
  'GET v1/conflicts/preview': answer_conflict_preview,
  'POST v1/conflicts/resolve': answer_conflict_resolve
}

const READERS = {
  'GET v1/vault/item': answer_item,
  'GET v1/vault/attachment': answer_attachment,
  'GET v1/search': answer_search,
  'GET v1/sessions': answer_sessions
}

/**
 * k1: keep the bytes of a refused write in quarantine, so the change is not
 * lost. A refused delete or list keeps nothing.
 * @param {{ storage: SyncStorage, request: import('node:http').IncomingMessage, action: string, path: string, owner: string, who: Caller | null }} call
 * @returns {Promise<string | null>}
 */
const hold_write = async ({ storage, request, action, path, owner, who }) => {
  if (action !== 'write' || !owner) return null
  const { body, packed } = await read_write(request).catch(() => ({
    body: null,
    packed: false
  }))
  if (!body) return null
  return await hold_refused({ storage, body, packed, path, owner, who })
}

/**
 * Read, list, write, or delete one stored file, after can() allows it. An
 * anonymous read gets a cache header the CDN may keep.
 * @param {{ storage: SyncStorage, rights: { grants: (owner: string) => Promise<{ grants: object[] }> }, admins: { has: (phone: string) => Promise<boolean> }, keep: ReturnType<typeof keeper>, events: ReturnType<typeof vault_events>, found: ReturnType<typeof folder_index>, door_for: ReturnType<typeof vault_doors>, org_doors: ReturnType<typeof org_vault_doors>, on_hold: (owner: string) => void, graph?: ReturnType<typeof plan_graph> }} sync
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {{ path: string, action: string, caller: Caller | null }} call caller is null when anonymous
 */
const answer_record = async (
  {
    storage,
    rights,
    admins,
    keep,
    events,
    door_for,
    org_doors,
    on_hold,
    found,
    graph
  },
  request,
  response,
  { path, action, caller }
) => {
  const [top, owner] = path.split('/')
  const who =
    ADMIN_FOLDERS.has(top) && caller?.phone
      ? { ...caller, admin: await admins.has(caller.phone) }
      : caller
  const { grants, member_of } = await caller_grants(
    { rights, storage },
    owner,
    who,
    path
  )
  const org = await org_of(storage, path, owner)
  if (!caller_allowed({ action, grants, member_of, org, path, who })) {
    if (is_person_path(path)) {
      const held = await hold_write({
        storage,
        request,
        action,
        path,
        owner,
        who
      })
      await keep_refusal({ storage, owner, entry: { path, action, who, held } })
    }
    door_for(owner)?.changed()
    throw new Status(HTTP.FORBIDDEN)
  }

  if (!caller && action === 'list') response.setHeader('cache-control', SHORT)
  if (action === 'list')
    return await answer_list(storage, request, response, path, who)
  if (action === 'get')
    return await answer_get(
      storage,
      response,
      path,
      caller
        ? null
        : { method: request.method, wanted: wanted_version(request.url), path }
    )

  const chat = is_actor(who) ? null : chat_target(path, action, request.headers)
  const session = is_actor(who) && session_write({ path, action })
  let target = chat
  if (is_actor(who)) target = session ? null : owned_target(path, action)
  if (target) {
    const { body, packed } =
      action === 'write'
        ? await read_write(request)
        : { body: null, packed: false }
    await hold_change({
      storage,
      ...target,
      action,
      who: chat ? { id: CHAT_ACTOR } : who,
      body,
      packed,
      base: version_from(request.headers['if-match']) ?? null
    })
    on_hold(target.owner)
    response.writeHead(HTTP.ACCEPTED)
    response.end()
    return
  }

  await change_record({
    storage,
    request,
    response,
    path,
    owner,
    action,
    who,
    keep
  })
  await found
    .changed(path)
    .catch(error => console.error('folder index', path, error))
  graph?.touch(path)
  response.end()
  org_doors.changed(path)
  if (!is_vault_note(path)) return
  events.send(path)
  door_for(owner)?.changed()
}

/**
 * w1: the door for one person's vault: the Mac's own door where one is set,
 * else that person's vault in storage, one door each.
 * @param {SyncStorage} storage
 * @param {ReturnType<typeof vault_door> | null} vault the Mac's door, if any
 * @returns {(phone: string | null | undefined) => ReturnType<typeof vault_door> | null}
 */
const vault_doors = (storage, vault) => {
  const doors = new Map()
  return phone => {
    if (vault) return vault
    if (!phone || !/^\+\d+$/.test(phone)) return null
    if (!doors.has(phone))
      doors.set(
        phone,
        vault_door({
          source: storage_source(storage, phone),
          owner: phone,
          cache: itemid_cache({ storage, owner: phone }),
          notes_cache: note_cache({ storage, owner: phone })
        })
      )
    return doors.get(phone)
  }
}

/**
 * One cached vault door for each org's notes, so a search reads each org index
 * once until an org file changes.
 * @param {SyncStorage} storage
 */
const org_vault_doors = storage => {
  const doors = new Map()
  const open = name => {
    if (!doors.has(name))
      doors.set(
        name,
        vault_door({ source: org_source(storage, name), owner: null })
      )
    return doors.get(name)
  }
  return {
    for: open,
    /** @param {string} path a stored path, as orgs/+name/Projects/a.md */
    changed(path) {
      const name = /^orgs\/(\+[^/]+)\//.exec(path)?.[1]
      if (name) doors.get(name)?.changed()
    },
    /** @param {string} name */
    drop(name) {
      doors.delete(name)
    }
  }
}

/**
 * What sync stores files in: the disk store locally, GCS in production.
 * `get(key, { raw: true })` hands back the stored bytes and whether they are
 * gzip (`packed`), so a `.gz` file goes out untouched.
 * @typedef {object} SyncStorage
 * @property {(key: string, options?: { raw?: boolean, fast?: boolean }) => Promise<{ body: Buffer, version: string | null, meta?: Record<string, string>, packed?: boolean } | null>} get
 * @property {(key: string, body: Buffer | string, options?: object) => Promise<string>} put
 * @property {(key: string, sources: string[], options?: object) => Promise<string>} [compose]
 * @property {(key: string, options?: object) => Promise<void>} delete
 * @property {(path: string) => Promise<{ files: string[], folders: string[] }>} list
 * @property {(path: string) => Promise<Record<string, string>>} walk
 * @property {(path: string, options?: { versions?: boolean, glob?: string }) => Promise<Record<string, { version?: string, size: number, updated: string }>>} walk_meta
 * @property {(scope: string, version: string) => Promise<string[]>} find
 * @property {(key: string) => Promise<string | null>} stat
 */

/** Files the vault serves to anyone: blog posters and the pages articles frame. */
const VAULT_FILES = [
  {
    prefix: 'v1/poster/',
    read: 'poster',
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': SHORT,
      'access-control-allow-origin': '*'
    }
  },
  {
    prefix: 'v1/blog-diagram/',
    read: 'diagram',
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': SHORT,
      'access-control-allow-origin': '*'
    }
  },
  {
    prefix: 'v1/blog-page/',
    read: 'blog_page',
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': SHORT
    }
  }
]

/**
 * A vault file open to anyone. False when the path names no such route.
 * @param {ReturnType<typeof import('./vault.js').vault_door> | null | undefined} vault
 * @param {string} path
 * @param {import('node:http').ServerResponse} response
 * @returns {Promise<boolean>}
 */
const answer_vault_file = async (vault, path, response) => {
  const route = VAULT_FILES.find(({ prefix }) => path.startsWith(prefix))
  if (!route) return false
  const name = path.slice(route.prefix.length)
  const body = vault
    ? await (route.read === 'blog_page'
        ? vault.blog_page(name)
        : vault[route.read](name))
    : null
  if (body === null) throw new Status(HTTP.NOT_FOUND)
  response.writeHead(HTTP.OK, route.headers)
  response.end(body)
  return true
}

/**
 * Answers a request that threw, logs what it must, and returns the status.
 * @param {any} error
 * @param {import('node:http').ServerResponse} response
 * @param {(line: string) => void} log
 */
const answer_failure = (error, response, log) => {
  const status = Number.isInteger(error.status)
    ? error.status
    : HTTP.INTERNAL_ERROR
  if (status === HTTP.INTERNAL_ERROR)
    log(hash_phones(`error ${error.stack ?? error}`))
  if (error.warning) log(hash_phones(`refused: ${error.warning}`))
  if (!response.headersSent)
    response
      .writeHead(status, { 'cache-control': 'no-store' })
      .end(error.warning)
  else response.destroy()
  return status
}

/**
 * The server, closing its graphs when it closes.
 * @param {import('node:http').Server} server
 * @param {{ close: () => Promise<void> }} graph
 * @param {{ close: () => Promise<void> } | null} [extra]
 */
const closes_graph = (server, graph, extra = null) => {
  const close_server = server.close.bind(server)
  server.close = callback => {
    const closing = Promise.all([graph.close(), extra?.close?.()]).then(
      () => {}
    )
    return close_server(async error => {
      await closing
      callback?.(error)
    })
  }
  return server
}

/**
 * Set the CORS headers for an allowed origin; answer a preflight.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {Set<string>} allowed
 * @returns {boolean} true when the request was a preflight, now answered
 */
const answer_cors = (request, response, allowed) => {
  const { origin } = request.headers
  if (origin && allowed.has(origin)) {
    response.setHeader('access-control-allow-origin', origin)
    response.setHeader('access-control-expose-headers', `etag, ${META_LIST}`)
  }
  response.setHeader('vary', 'origin')
  if (request.method !== 'OPTIONS') return false
  if (!origin || !allowed.has(origin)) throw new Status(HTTP.FORBIDDEN)
  response.writeHead(HTTP.NO_CONTENT, PREFLIGHT).end()
  return true
}

/** The body of a JSON request, or a bad request status. */
const json_body = async request => {
  try {
    const text = (await read_body(request)).toString('utf8')
    return text ? JSON.parse(text) : {}
  } catch {
    throw new Status(HTTP.BAD_REQUEST)
  }
}

/**
 * Answer the Dashboard's graph routes: feeds and suggested links; null for any
 * other.
 * @param {string} route
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {Record<string, any>} context
 */
const answer_graph_cards = async (
  route,
  request,
  response,
  { storage, who_is, door_for, graphs }
) => {
  if (route === 'GET v1/vault/feeds') {
    const who = person_only(await who_is(request))
    if (!graphs) throw new Status(HTTP.NOT_FOUND)
    const html = await person_feeds({
      graphs,
      owner: who.phone,
      read_note: async file => {
        const page = await storage.get(file).catch(() => null)
        return page ? text_of(page.body) : ''
      }
    })
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store'
    })
    response.end(html)
    return who
  }
  if (route === 'GET v1/vault/suggestions') {
    const who = person_only(await who_is(request))
    if (!graphs) throw new Status(HTTP.NOT_FOUND)
    const html = await person_suggestions({
      storage,
      graphs,
      owner: who.phone
    })
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store'
    })
    response.end(html)
    return who
  }
  if (
    route === 'POST v1/vault/suggestions/link' ||
    route === 'POST v1/vault/suggestions/skip'
  ) {
    const who = person_only(await who_is(request))
    const door = door_for(who.phone)
    if (!door?.ready || !graphs) throw new Status(HTTP.NOT_FOUND)
    const body = await json_body(request)
    const save = route.endsWith('/link') ? person_link : person_skip
    try {
      await save({ storage, graphs, owner: who.phone, door, body })
    } catch (error) {
      if (!error.status) throw error
      throw new Status(error.status)
    }
    response.writeHead(HTTP.NO_CONTENT)
    response.end()
    return who
  }
  return null
}

/**
 * Answer the remember, dashboard, gate, and clipping routes; null for any other.
 * @param {string} route
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {Record<string, any>} context
 */
const answer_memory = async (
  route,
  request,
  response,
  { storage, who_is, door_for, graphs, plans, log }
) => {
  if (route === 'POST v1/remember') {
    const who = owner_of(await who_is(request))
    const owner = who.phone
    const door = door_for(owner)
    if (!door?.ready) throw new Status(HTTP.NOT_FOUND)
    const body = await json_body(request)
    try {
      const answer = await remember_answer({
        storage,
        owner,
        door,
        params: body,
        graphs
      })
      answer_json(response, answer)
    } catch (error) {
      if (!error.status) throw new Status(HTTP.BAD_REQUEST)
      throw error
    }
    return who
  }
  if (route === 'GET v1/dashboard') {
    const who = person_only(await who_is(request))
    const door = door_for(who.phone)
    if (!door?.ready) throw new Status(HTTP.NOT_FOUND)
    const html = await person_dashboard({
      storage,
      owner: who.phone,
      door,
      graphs,
      plans,
      log
    })
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store'
    })
    response.end(html)
    return who
  }
  if (route === 'GET v1/gates') {
    const who = person_only(await who_is(request))
    const door = door_for(who.phone)
    if (!door?.ready) throw new Status(HTTP.NOT_FOUND)
    const html = await person_gates({ door, storage, phone: who.phone })
    response.writeHead(HTTP.OK, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store'
    })
    response.end(html)
    return who
  }
  if (route === 'POST v1/gates/answer' || route === 'POST v1/gates/undo') {
    const who = person_only(await who_is(request))
    const door = door_for(who.phone)
    if (!door?.ready) throw new Status(HTTP.NOT_FOUND)
    const body = await json_body(request)
    try {
      const save = route.endsWith('/answer')
        ? person_approve_gate
        : person_undo_gate
      await save({ storage, owner: who.phone, door, body })
    } catch (error) {
      if (!error.status) throw error
      response.writeHead(error.status, {
        'content-type': 'text/plain; charset=utf-8'
      })
      response.end(error.message)
      return who
    }
    response.writeHead(HTTP.NO_CONTENT)
    response.end()
    return who
  }
  if (route === 'GET v1/vault/clippings') {
    const who = person_only(await who_is(request))
    await answer_clippings({ storage, response, who })
    return who
  }
  if (route === 'POST v1/vault/clippings/file') {
    const who = person_only(await who_is(request))
    await answer_file_clipping({ request, response, storage, who })
    return who
  }
  if (route === 'POST v1/vault/clippings/unfile') {
    const who = person_only(await who_is(request))
    await answer_unfile_clipping({ request, response, storage, who })
    return who
  }
  return null
}

/**
 * Pick the handler for one request. Returns the caller it resolved, so the
 * log line can name them, plus the status to log.
 * @param {Record<string, any>} context
 */
const make_dispatch =
  ({
    storage,
    rights,
    halo_pass_secret,
    alert_call,
    alert_webhook,
    halo_statuses,
    log,
    who_is,
    admins,
    graph,
    door_for,
    org_doors,
    found,
    vault,
    events,
    commons_plans,
    conflict_context,
    deciders,
    keep,
    on_hold,
    git_app,
    git_fetch,
    graphs
  }) =>
  async (request, response, path) => {
    const { method } = request
    if (path === null) throw new Status(HTTP.BAD_REQUEST)
    const route = `${method} ${path}`
    if (route === 'GET health') {
      response.writeHead(HTTP.OK, { 'content-type': 'text/plain' })
      response.end('ok')
      return null
    }
    if (path.startsWith('sites/') || path.startsWith('v1/sites/')) {
      const who = site_caller(path, request, halo_pass_secret)
      await site_request({
        storage,
        method,
        path,
        who,
        response,
        read_body: () => read_body(request)
      })
      return who
    }
    if (route === 'POST v1/halo-watch/run') {
      await answer_halo_alerts(request, response, {
        alert_call,
        alert_webhook,
        halo_statuses,
        log,
        storage
      })
      return null
    }
    if (route === 'GET halos/quiet.json') {
      const who = await who_is(request)
      if (!who?.phone) throw new Status(HTTP.UNAUTHORIZED)
      await answer_quiet(response, who, { admins, halo_statuses, storage })
      return who
    }
    if (route === 'GET v1/network')
      return answer_json(response, { people: await network_people(storage) })
    if (route === 'GET v1/orgs')
      return answer_orgs(request, response, { storage, admins, who_is })
    const org_call = org_route(path, method)
    if (org_call) {
      const caller = await who_is(request)
      const owner = owner_of(caller)
      const who = { ...owner, admin: await admins.has(owner.phone) }
      try {
        await answer_org_call({ request, response, org_call, who, storage })
      } finally {
        org_doors.drop(org_call.name)
      }
      return caller
    }
    if (route === 'POST v1/git-token') {
      const who = await who_is(request)
      if (!who?.harness) throw new Status(HTTP.UNAUTHORIZED)
      await answer_git_token(request, response, who, {
        git_app,
        git_fetch,
        log,
        storage
      })
      return who
    }
    if (Object.hasOwn(READERS, route)) {
      const who = await who_is(request)
      const read = READERS[route]
      await read({
        door_for,
        storage,
        rights,
        graph,
        request,
        response,
        who,
        found,
        log
      })
      return who
    }
    if (method === 'GET' && (await answer_vault_file(vault, path, response)))
      return null
    const memory_who = await answer_memory(route, request, response, {
      storage,
      who_is,
      door_for,
      graphs,
      plans: graph,
      log
    })
    if (memory_who) return memory_who
    const card_who = await answer_graph_cards(route, request, response, {
      storage,
      who_is,
      door_for,
      graphs
    })
    if (card_who) return card_who
    if (path.startsWith('v1/vault/') && method === 'GET') {
      const who = await who_is(request)
      await answer_own_vault({
        door_for,
        org_doors,
        events,
        commons_plans,
        storage,
        rights,
        graph,
        who,
        path,
        request,
        response,
        door_own: Boolean(vault),
        log
      })
      return who
    }
    const conflict_reader = CONFLICT_ROUTES[route]
    if (conflict_reader)
      return conflict_reader(request, response, conflict_context)
    if (DECIDE.test(route)) return answer_decision(request, response, deciders)
    if (route === 'POST v1/halo-pass') {
      const who = await who_is(request)
      if (!who?.phone) throw new Status(HTTP.UNAUTHORIZED)
      answer_halo_pass(response, who, halo_pass_secret)
      return who
    }
    const record = path.startsWith('v1/') ? path.slice(3) : path
    const action = action_for(method, record)
    if (!action) throw new Status(HTTP.METHOD_NOT_ALLOWED)
    const who = await who_is(request)
    await answer_record(
      {
        storage,
        rights,
        admins,
        keep,
        events,
        door_for,
        org_doors,
        on_hold,
        found,
        graph
      },
      request,
      response,
      {
        path: record,
        action,
        caller: who
      }
    )
    return who
  }

/**
 * The sync service.
 * @param {object} options
 * @param {SyncStorage} options.storage
 * @param {{ grants: (owner: string) => Promise<{ grants: object[] }> }} options.rights
 * @param {string} options.project
 * @param {() => Promise<Record<string, string>>} options.certs
 * @param {string} [options.issuer] the token issuer; Firebase's by default
 * @param {string | undefined} options.halo_pass_secret enables the pass routes
 * @param {string | null} [options.alert_token]
 * @param {string | null} [options.alert_webhook]
 * @param {(() => Promise<Map<string, string>>) | null} [options.halo_statuses] provider status per halo name
 * @param {string[]} [options.origins] sites allowed to read and write
 * @param {{ app_id: string, private_key: string } | null} [options.git_app]
 * @param {typeof fetch} [options.git_fetch]
 * @param {ReturnType<typeof import('./vault.js').vault_door> | null} [options.vault] the Mac's vault door (vlt1); off by default
 * @param {number} [options.commons_ms] how long the plans others share stay held
 * @param {ReturnType<typeof vault_events>} [options.events] pushes a vault note change to open pages
 * @param {(owner: string) => void} [options.on_hold] told each time an actor's change waits in quarantine (l3)
 * @param {{ state: string, root: string, owner: string } | null} [options.conflicts] the Mac's conflict ledger
 * @param {(graph: ReturnType<typeof plan_graph>) => void} [options.on_graph]
 * @param {{ close: () => Promise<void> } | null} [options.graphs]
 * @param {(...parts: unknown[]) => void} [options.log]
 */
export const sync_service = ({
  storage,
  rights,
  project,
  certs,
  issuer,
  halo_pass_secret,
  alert_token = null,
  alert_webhook = null,
  halo_statuses = null,
  origins = [],
  git_app = null,
  git_fetch = fetch,
  vault = null,
  commons_ms = COMMONS_MS,
  events = vault_events(),
  on_hold = () => {},
  conflicts = null,
  on_graph = () => {},
  graphs = null,
  log = console.info
}) => {
  const pins = storage_pins(storage, issuer ? PINS_REALNESS : undefined)
  const allowed = new Set(origins)
  const alert_call = alert_caller(alert_token)
  const fenced = fence_reader(storage)
  const [door_for, found] = [vault_doors(storage, vault), folder_index(storage)]
  const org_doors = org_vault_doors(storage)
  const commons_plans = held_commons(storage, rights, commons_ms)
  const graph = plan_graph({ storage, rights, log })
  on_graph(graph)
  void warm_shared(storage, found, log)

  /** A halo's record pass, checked against the key it registered. */
  const who_is = async request => {
    const header = request.headers.authorization
    if (!header) return null
    const token = /^Bearer (\S+)$/.exec(header)?.[1]
    if (!token) throw new Status(HTTP.UNAUTHORIZED)
    if (token.split('.').length === 2)
      return pass_identity(token, { halo_pass_secret, storage, fenced })
    try {
      return await identify(token, { project, certs, issuer, pins })
    } catch {
      throw new Status(HTTP.UNAUTHORIZED)
    }
  }

  const admins = admin_list(storage)
  const keep = keeper(storage)
  const deciders = { storage, keep, who_is }
  const conflict_context = { conflicts, who_is }
  const dispatch = make_dispatch({
    storage,
    rights,
    halo_pass_secret,
    alert_call,
    alert_webhook,
    halo_statuses,
    log,
    who_is,
    admins,
    graph,
    door_for,
    org_doors,
    found,
    vault,
    events,
    commons_plans,
    conflict_context,
    deciders,
    keep,
    on_hold,
    git_app,
    git_fetch,
    graphs
  })

  const server = create_server((request, response) =>
    timing(async () => {
      if (answer_release(request, response)) return
      const started = Date.now()
      const path = request_path(request.url)
      /** @type {{ phone: string } | { halo_name: string } | { recovery: string, id: string, paths: string[] | null } | { harness: string, id: string, paths: string[] | null } | null} */
      let who = null
      /** @type {number} */
      let status = HTTP.OK
      try {
        if (answer_cors(request, response, allowed)) {
          status = HTTP.NO_CONTENT
          return
        }
        who = await dispatch(request, response, path)
        status = response.statusCode
      } catch (error) {
        status = answer_failure(error, response, log)
      } finally {
        if (!(status === HTTP.OK && routine(request.method, path)))
          log(hash_phones(request_line(who, request, path, status, started)))
      }
    })
  )
  return closes_graph(server, graph, graphs)
}
