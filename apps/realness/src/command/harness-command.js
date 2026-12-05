import { existsSync as exists_sync } from 'node:fs'
import { basename, join } from 'node:path'
import { client } from '#root/src/files/client.js'
import { person_target, sync_target } from '#root/src/files/target.js'
import { actor_client, actor_url } from '#root/src/harness/actor.js'
import { return_files } from '#root/src/harness/return.js'
import { refresh_actor } from '#root/src/harness/refresh.js'
import {
  find_root,
  sync_harness,
  use_harness_state
} from '#root/src/harness/harness.js'
import { turn_end, turn_start } from '#root/src/harness/turns.js'
import { claim_turn_sync } from '#root/src/harness/sync-lock.js'
import { prepare_actor_state } from '#root/src/harness/state.js'

export const SYNC_PAUSED = 'sync-paused'
/** While this file exists, a harness sync goes to local sync or nowhere. */
export const SYNC_LOCAL_ONLY = 'sync-local-only'

/** @typedef {Awaited<ReturnType<typeof sync_harness>> & { dry_run?: boolean }} HarnessResult */
/** @typedef {{ local: boolean, url: string, get_token: () => Promise<string | null> }} SyncTarget */

/**
 * Print one sync's moves, conflicts, and refusals, or one JSON line.
 * @param {HarnessResult} result
 * @param {{ command: string, json: boolean, stdout: NodeJS.WritableStream, stderr: NodeJS.WritableStream, label?: string | null }} io label names the target when a run syncs two
 * @returns {0 | 1} the exit code: 1 when anything conflicted or was refused
 */
const report_harness = (
  result,
  { command, json, stdout, stderr, label = null }
) => {
  const { harness, synced, refused } = result
  const reports = {
    ...(harness && {
      'harness history': harness.sessions,
      harness: harness.files,
      ...(harness.memory && { 'harness memory': harness.memory })
    }),
    ...Object.fromEntries(
      Object.entries(synced).map(([path, report]) => [
        harness ? `old place ${path}` : path,
        report
      ])
    )
  }
  const failed =
    Object.values(reports).some(report => report.conflicts.length) ||
    Object.keys(refused).length > 0
  if (json) {
    stdout.write(
      `${JSON.stringify({ ok: !failed, command, ...(label && { target: label }), result })}\n`
    )
    return failed ? 1 : 0
  }
  if (label) stdout.write(`${label}\n`)
  if (result.dry_run) stdout.write('dry run: nothing written\n')
  for (const name of harness?.files.too_big ?? [])
    stdout.write(`  too big, left home: ${name}\n`)
  for (const [path, report] of Object.entries(reports)) {
    const moved = Object.entries(report).filter(
      ([kind, names]) =>
        Array.isArray(names) && kind !== 'unchanged' && names.length
    )
    stdout.write(
      `${path}: ${moved.map(([kind, names]) => `${kind} ${names.length}`).join(', ') || 'unchanged'}\n`
    )
    const named = result.dry_run
      ? moved.map(([kind]) => kind)
      : ['kept_both', 'held', 'conflicts']
    for (const kind of named)
      for (const name of report[kind]) {
        const ours = report.sessions[name]
        stdout.write(
          `  ${kind}: ${name}${ours ? ` (ours: turn ${ours.turn} of ${basename(ours.session)})` : ''}\n`
        )
      }
  }
  for (const [path, reason] of Object.entries(refused))
    stderr.write(`refused ${path}: ${reason}\n`)
  if (!Object.keys(synced).length && !Object.keys(refused).length)
    stdout.write('Nothing to sync.\n')
  return failed ? 1 : 0
}

/** @param {string[]} rest */
const harness_options = rest => {
  const option = name => {
    const at = rest.indexOf(`--${name}`)
    return at === -1 ? undefined : rest.splice(at, 2)[1]
  }
  const session = option('session')
  const turn = Number(option('turn') ?? 0)
  const no_sync = rest.includes('--no-sync')
  if (no_sync) rest.splice(rest.indexOf('--no-sync'), 1)
  return { no_sync, session, turn }
}

/**
 * Why a command cannot run as asked, or null.
 * @param {string} command
 * @param {{ actor: boolean, session?: string }} call
 */
const usage_of = (command, { actor, session }) => {
  if (command.startsWith('turn') && !session)
    return 'turn commands need --session <file>'
  if (command === 'return' && !actor) return 'return runs on an actor'
  return null
}

/**
 * k3: an actor's sync is its return: changes since its start copy, to quarantine.
 * @param {{ root: string, state: string, service_url?: string, issue?: () => Promise<string> }} options
 */
const return_actor = async ({ root, state, service_url, issue }) => {
  const { store } = await actor_client({
    url: service_url ?? (await actor_url(root, state)),
    issue,
    state
  })
  return return_files({ root, state, store })
}

/**
 * @returns {Promise<number | null>} Exit code when turn-end stopped early, else null.
 */
const end_turn = async ({
  actor,
  command,
  local,
  json,
  no_sync,
  root,
  session,
  state,
  stdout,
  turn
}) => {
  if (command !== 'turn-end') return null
  const logged = await turn_end({ root, state, session, turn })
  if (logged.length && !json && !actor)
    stdout.write(`turn ${turn}: ${logged.length} change(s) logged\n`)
  if (actor && !no_sync) return null
  const syncs = !no_sync && !actor && local
  const claimed = syncs && claim_turn_sync(state)
  if (claimed) return null
  const skipped = syncs ? 'another turn-end is syncing' : null
  if (skipped && !json) stdout.write(`turn ${turn}: ${skipped}\n`)
  if (json)
    stdout.write(
      `${JSON.stringify({
        ok: true,
        command,
        result: {
          logged: logged.length,
          synced: false,
          ...(skipped && { skipped })
        }
      })}\n`
    )
  return 0
}

/**
 * Why this sync should not run: paused, or local-only with production as the
 * target. A dry run writes nothing, so it is never held.
 * @returns {{ message: string, result: object } | null}
 */
const held_back = (state, where) => {
  if (exists_sync(join(state, SYNC_PAUSED)))
    return {
      message: `sync paused: remove ${join(state, SYNC_PAUSED)} to resume`,
      result: { paused: true }
    }
  if (where && !where.local && exists_sync(join(state, SYNC_LOCAL_ONLY)))
    return {
      message: `local sync is down; skipped, not sent to ${where.url}. Remove ${join(state, SYNC_LOCAL_ONLY)} to allow it`,
      result: { local_only: true }
    }
  return null
}

/** Production after an explicit sync to the local stack, unless held home. */
const second_target = async ({ also, command, state, to }) =>
  command === 'sync' &&
  to.local &&
  also &&
  !exists_sync(join(state, SYNC_LOCAL_ONLY))
    ? await also()
    : null

/**
 * Report the local sync, then run the same sync against production.
 * Not signed in to production skips it; local already holds the files.
 */
const then_production = async (
  result,
  second,
  sync_to,
  { command, dry_run, json, stdout, stderr, to_url }
) => {
  const io = { command, json, stdout, stderr }
  const code = report_harness(dry_run ? { ...result, dry_run } : result, {
    ...io,
    label: `local (${to_url})`
  })
  const token = await second.get_token()
  if (!token) {
    stderr.write('production skipped: not signed in; run realness login\n')
    return code
  }
  const cloud = await sync_to(second.url, token)
  if (dry_run) cloud.dry_run = true
  return Math.max(
    code,
    report_harness(cloud, { ...io, label: `production (${second.url})` })
  )
}

/**
 * Run the same harness command on desktop and actors, with their own credentials.
 * @param {string[]} args
 * @param {object} [options]
 * @param {boolean} [options.actor]
 * @param {string} [options.root]
 * @param {string} [options.state]
 * @param {() => Promise<SyncTarget>} [options.target] Where desktop sync goes: the local stack when it is up
 * @param {(() => Promise<SyncTarget | null>) | null} [options.also] After an explicit sync to the local stack, a second target: production, so iCloud and the cloud both hold the files
 * @param {string} [options.service_url]
 * @param {() => Promise<string>} [options.issue]
 * @param {NodeJS.WriteStream & { fd: 1 }} [options.stdout]
 * @param {NodeJS.WriteStream & { fd: 2 }} [options.stderr]
 */
export const run_harness = async (
  args,
  {
    actor = false,
    root: root_option,
    state: state_option,
    target = sync_target,
    also = target === sync_target ? person_target : null,
    service_url,
    issue,
    stdout = process.stdout,
    stderr = process.stderr
  } = {}
) => {
  let root = root_option
  let state = state_option
  const [command, ...rest] = args
  const json = rest.includes('--json')
  const dry_run = command === 'sync' && rest.includes('--dry-run')
  const { no_sync, session, turn } = harness_options(rest)
  const message = usage_of(command, { actor, session })
  if (message) {
    if (json)
      stdout.write(
        `${JSON.stringify({
          ok: false,
          command,
          error: { code: 'usage', message }
        })}\n`
      )
    else stderr.write(`realness: ${message}\n`)
    return 2
  }
  root ??= actor ? '/realness' : find_root()
  if (actor) state = await prepare_actor_state(root, { state })
  else state ??= use_harness_state(root)

  if (command === 'turn-start') {
    await turn_start({ root, state, session })
    if (actor)
      await refresh_actor({ root, state, issue }).catch(error =>
        stderr.write(`realness: vault refresh skipped: ${error.message}\n`)
      )
    if (json)
      stdout.write(`${JSON.stringify({ ok: true, command, result: null })}\n`)
    return 0
  }
  const where = actor ? null : await target()
  const early = await end_turn({
    actor,
    command,
    local: where?.local,
    json,
    no_sync,
    root,
    session,
    state,
    stdout,
    turn
  })
  if (early !== null) return early
  const held = dry_run ? null : held_back(state, where)
  if (held) {
    stdout.write(
      json
        ? `${JSON.stringify({ ok: true, command, result: held.result })}\n`
        : `${held.message}\n`
    )
    return 0
  }
  if (actor) {
    const result = await return_actor({ root, state, service_url, issue })
    stdout.write(
      `${JSON.stringify(json ? { ok: true, command, result } : result)}\n`
    )
    return 0
  }
  const to = /** @type {NonNullable<typeof where>} */ (where)
  const sync_to = (url, token) =>
    sync_harness({
      root,
      state,
      store: client({ url: service_url ?? url, token, state }),
      plans: rest.filter(
        arg => !['--deletes', '--json', '--dry-run', '--repair'].includes(arg)
      ),
      deletes: rest.includes('--deletes') ? 'all' : 'explained',
      repair: rest.includes('--repair'),
      defer_edits: command === 'turn-end',
      dry_run
    })
  const token = await to.get_token()
  if (!token) throw new Error('not signed in; run realness login')
  const result = await sync_to(to.url, token)
  const second = await second_target({ also, command, state, to })
  if (second)
    return then_production(result, second, sync_to, {
      to_url: to.url,
      command,
      dry_run,
      json,
      stdout,
      stderr
    })
  if (dry_run) result.dry_run = true
  return report_harness(result, { command, json, stdout, stderr })
}
