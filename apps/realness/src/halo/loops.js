import {
  existsSync as exists_sync,
  mkdirSync as mkdir_sync,
  readFileSync as read_file_sync
} from 'node:fs'
import { EventEmitter } from 'node:events'
import { write_file_durable } from './durable.js'
import { dirname, join } from 'node:path'
import { hostname } from 'node:os'
import { BadRequest } from './errors.js'
import { MIB, MS_PER_MINUTE } from '#root/lib/units.js'
import { escape, item_html } from '#root/lib/items.js'
import { LOOP } from '#root/lib/loop-states.js'
/* eslint-disable no-await-in-loop -- each loop run finishes before the next starts */

const MAX_RUNS = 20

const GOAL_LIMIT = 4000
/**
 * @param {string} goal
 * @param {boolean} [once] one plain prompt, then exit
 * @param {string} [runtime] a box has no systemd
 * @param {string} [session_dir] where pi writes its session, when it is not the loop's own
 */
export const launch_argv = (
  goal,
  once = false,
  runtime = 'firecracker',
  session_dir = ''
) => {
  const run = [
    '/usr/local/bin/node',
    '/usr/local/bin/realness-loop-run',
    ...(once ? ['--once'] : []),
    ...(session_dir ? ['--sessions', session_dir] : []),
    goal
  ]
  return runtime === 'box'
    ? [
        'sh',
        '-c',
        'setsid -f /usr/sbin/runuser -u realness -- env HOME=/realness USER=realness "$@" </dev/null >/dev/null 2>&1',
        'sh',
        ...run
      ]
    : [
        'systemd-run',
        '--unit=realness-loop',
        '--uid=realness',
        '--gid=realness',
        '--collect',
        ...run
      ]
}
/** @type {Set<string>} */
const LIVE = new Set([LOOP.states.starting, LOOP.states.running])
export const STOP_ARGV = ['systemctl', 'stop', 'realness-loop']
export const BOX_STOP_ARGV = ['pkill', '-f', '/usr/local/bin/realness-loop-run']
/** @param {string} [runtime] */
export const stop_argv = runtime =>
  runtime === 'box' ? BOX_STOP_ARGV : STOP_ARGV

const LOG_BYTES = 2 * MIB
export const LOG_ARGV = [
  'sh',
  '-c',
  `cd /realness/work/loop && cat stderr.log events.jsonl 2>/dev/null | tail -c ${LOG_BYTES}`
]

export const PROBE_ARGV = [
  '/usr/local/bin/node',
  '-e',
  read_file_sync(new URL('./loop-probe.js', import.meta.url), 'utf8')
]

/** Why a running loop should stop now, or null. */
export const stop_reason = (
  probe,
  loop,
  { max_runs, deadline_ms, now = Date.now() }
) => {
  if (probe.state === 'exited') return 'exited'
  if (probe.quota) return 'quota'
  if (probe.runs >= max_runs) return 'runs'
  if (now - Date.parse(loop.started) >= (loop.deadline_ms ?? deadline_ms))
    return 'deadline'
  return null
}

/**
 * One tracked loop, as saved in the loops file.
 * @typedef {object} LoopRecord
 * @property {string} [parent] absent on the record `report` returns
 * @property {string} [owner] kept after the loop's box is gone
 * @property {number} depth
 * @property {string} [goal] absent on the record `report` returns
 * @property {string} status
 * @property {string} started
 * @property {boolean} [once]
 * @property {number} [deadline_ms] overrides the halo's deadline
 * @property {string} [reason]
 * @property {number} [runs]
 * @property {number} [tokens]
 * @property {string[]} [tail] the last lines of the loop's own log
 * @property {string} [ended]
 * @property {string} [checked]
 * @property {string} [error]
 */

export class Loops {
  /** @type {import('./actors.js').ActorStore} */
  store
  /** @type {string} */
  file
  /** @type {number} */
  max_depth
  /** @type {number} */
  max_children
  /** @type {number} */
  max_runs
  /** @type {number} */
  deadline_ms
  /** @type {{ put: (path: string, body: string) => Promise<unknown>, get: (path: string) => Promise<unknown> } | null} */
  mirror
  /** @type {string} */
  halo
  /** @type {Record<string, LoopRecord>} */
  loops = {}
  events = new EventEmitter()
  /** @type {Promise<unknown>} */
  tail = Promise.resolve()

  /**
   * @param {import('./actors.js').HaloStore} store
   * @param {object} [options]
   * @param {string} [options.file]
   * @param {number} [options.max_depth]
   * @param {number} [options.max_children]
   * @param {number} [options.max_runs]
   * @param {number} [options.deadline_ms]
   * @param {{ put: (path: string, body: string) => Promise<unknown>, get: (path: string) => Promise<unknown> } | null} [options.mirror]
   * @param {string} [options.halo]
   */
  constructor(
    store,
    {
      file = join(store.volume, 'loops.json'),
      max_depth = Number(process.env.LOOP_MAX_DEPTH ?? 1),
      max_children = Number(process.env.LOOP_MAX_CHILDREN ?? 3),
      max_runs = Number(process.env.LOOP_MAX_RUNS ?? MAX_RUNS),
      deadline_ms = Number(process.env.LOOP_DEADLINE_MIN ?? 60) * MS_PER_MINUTE,
      mirror = null,
      halo = hostname()
    } = {}
  ) {
    Object.assign(this, {
      store,
      file,
      max_depth,
      max_children,
      max_runs,
      deadline_ms,
      mirror,
      halo
    })
    this.loops = exists_sync(file)
      ? JSON.parse(read_file_sync(file, 'utf8'))
      : {}
    this.tail = Promise.resolve()
  }

  depth(id) {
    return this.loops[id]?.depth ?? 0
  }

  children(id) {
    return Object.entries(this.loops).filter(
      ([, loop]) => loop.parent === id && LIVE.has(loop.status)
    )
  }

  /**
   * One start at a time, so two requests cannot both pass the limits.
   * @param {string} parent_id
   * @param {string} goal
   * @param {{ once?: boolean, deadline_ms?: number }} [options]
   */
  start(parent_id, goal, options = {}) {
    const result = this.tail.then(() => this.#start(parent_id, goal, options))
    this.tail = result.catch(() => {})
    return result
  }

  /**
   * @param {string} parent_id
   * @param {string} goal
   * @param {{ once?: boolean, deadline_ms?: number, session_dir?: string }} [options]
   */
  async #start(
    parent_id,
    goal,
    { once = false, deadline_ms, session_dir = '' } = {}
  ) {
    const parent = this.store.get(parent_id)
    if (!parent?.owner) throw new BadRequest('loop needs an owned actor')
    if (typeof goal !== 'string' || !goal.trim() || goal.length > GOAL_LIMIT)
      throw new BadRequest(`goal must be 1 to ${GOAL_LIMIT} characters`)
    const depth = this.depth(parent_id) + 1
    if (depth > this.max_depth)
      throw new BadRequest(`loops may nest ${this.max_depth} deep`)
    if (this.children(parent_id).length >= this.max_children)
      throw new BadRequest(`at most ${this.max_children} loops at once`)
    const record = await this.store.create(parent.owner)
    this.loops[record.id] = {
      parent: parent_id,
      owner: parent.owner,
      depth,
      goal,
      status: LOOP.states.starting,
      started: new Date().toISOString(),
      ...(once ? { once } : {}),
      ...(deadline_ms ? { deadline_ms } : {}),
      ...(session_dir ? { session_dir } : {})
    }
    this.#save()
    const loop = this.loops[record.id]
    try {
      const { exit_code, stderr_b64 } = await this.store.exec(
        record.id,
        launch_argv(goal, once, this.store.runtime, session_dir),
        { cwd: '/' }
      )
      if (exit_code !== 0)
        throw new Error(
          Buffer.from(stderr_b64 ?? '', 'base64')
            .toString()
            .trim() || `exit ${exit_code}`
        )
      loop.status = LOOP.move(loop.status, LOOP.states.running)
      this.store.begin_work(record.id, 'loop')
    } catch (error) {
      Object.assign(loop, {
        status: LOOP.move(loop.status, LOOP.states.failed),
        error: error.message
      })
      throw error
    } finally {
      this.#save()
      await this.#publish(record.id)
    }
    return { id: record.id, depth }
  }

  /**
   * What a parent may read of its loop: the halo's record and the last
   * probe's log tail. Never execs, so reading never wakes an idle loop.
   */
  report(parent_id, loop_id) {
    const loop = this.loops[loop_id]
    if (!loop || loop.parent !== parent_id) throw new BadRequest('no such loop')
    const report = { id: loop_id, ...loop }
    delete report.parent
    delete report.goal
    return report
  }

  /** One loop as an HTML item for the global admin view. */
  #record_html(id) {
    const loop = {
      id,
      halo: this.halo,
      ...this.loops[id],
      owner: this.loops[id].owner ?? this.store.get(id)?.owner ?? ''
    }
    const fields = [
      'id',
      'halo',
      'owner',
      'parent',
      'depth',
      'status',
      'reason',
      'runs',
      'tokens',
      'started',
      'ended',
      'checked',
      'error'
    ]
    return item_html(
      'loop',
      Object.fromEntries(fields.map(name => [name, loop[name] ?? ''])),
      { extra: `<p itemprop="goal">${escape(loop.goal)}</p>` }
    )
  }

  /** Mirror a loop to Storage; a failed write waits for the next change. */
  async #publish(id) {
    if (!this.mirror) return
    try {
      await this.mirror.put(`loops/${id}/record.html`, this.#record_html(id))
    } catch (error) {
      this.loops[id].error = `mirror: ${error.message}`
    }
  }

  async #stop_requested(id) {
    if (!this.mirror) return false
    try {
      return Boolean(await this.mirror.get(`loops/${id}/stop.html`))
    } catch {
      return false
    }
  }

  /** Every loop whose actor this owner holds, newest first. */
  of_owner(owner) {
    return this.all().filter(loop => loop.owner === owner)
  }

  /** Every loop on this halo with its owner; the admin view. */
  all() {
    return Object.entries(this.loops)
      .map(([id, { tail, ...loop }]) => ({
        id,
        ...loop,
        owner: loop.owner ?? this.store.get(id)?.owner ?? null
      }))
      .sort((a, b) => b.started.localeCompare(a.started))
  }

  /** One pass over running loops; each failure is its own. */
  async watch(now = Date.now()) {
    const stopped = []
    for (const [id, loop] of Object.entries(this.loops)) {
      if (loop.status !== LOOP.states.running) continue
      this.store.begin_work(id, 'loop')
      try {
        if (await this.#stop_requested(id)) {
          await this.stop(id, 'admin')
          stopped.push({ id, reason: 'admin' })
          continue
        }
        const { exit_code, stdout_b64 } = await this.store.exec(
          id,
          PROBE_ARGV,
          { cwd: '/' }
        )
        if (exit_code !== 0) throw new Error(`probe exit ${exit_code}`)
        const probe = JSON.parse(Buffer.from(stdout_b64, 'base64').toString())
        Object.assign(loop, {
          runs: probe.runs,
          tokens: probe.tokens ?? 0,
          tail: Array.isArray(probe.tail) ? probe.tail : [],
          checked: new Date(now).toISOString()
        })
        const reason = stop_reason(probe, loop, {
          max_runs: this.max_runs,
          deadline_ms: this.deadline_ms,
          now
        })
        if (reason) {
          await this.stop(id, reason)
          stopped.push({ id, reason })
        }
      } catch (error) {
        loop.error = error.message
      }
      if (loop.status === LOOP.states.running) await this.#publish(id)
    }
    this.#save()
    return stopped
  }

  /** Where a stopped loop's log stays once its box is gone. */
  log_path(id) {
    return join(dirname(this.file), 'loop-logs', `${id}.log`)
  }

  /**
   * The reason a loop stopped, the moment it stops.
   * @param {string} id
   * @returns {Promise<string | undefined>}
   */
  stopped(id) {
    const loop = this.loops[id]
    if (loop?.status !== LOOP.states.running)
      return Promise.resolve(loop?.reason)
    return new Promise(done => {
      const on_stop = (stopped_id, reason) => {
        if (stopped_id !== id) return
        this.events.off('stopped', on_stop)
        done(reason)
      }
      this.events.on('stopped', on_stop)
    })
  }

  async stop(id, reason) {
    const loop = this.loops[id]
    if (reason !== 'exited')
      await this.store.exec(id, stop_argv(this.store.runtime), { cwd: '/' })
    const { stdout_b64 = '' } = await this.store.exec(id, LOG_ARGV, {
      cwd: '/'
    })
    mkdir_sync(dirname(this.log_path(id)), { recursive: true })
    write_file_durable(this.log_path(id), Buffer.from(stdout_b64, 'base64'))
    Object.assign(loop, {
      status: LOOP.move(loop.status, LOOP.states.stopped),
      reason,
      ended: new Date().toISOString()
    })
    this.events.emit('stopped', id, reason)
    this.#save()
    await this.#publish(id)
    this.store.end_work(id, 'loop')
    await this.store.destroy(id)
  }

  #save() {
    write_file_durable(this.file, `${JSON.stringify(this.loops, null, 2)}\n`)
  }
}
