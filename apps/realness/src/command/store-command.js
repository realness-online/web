import { execFile as exec_file } from 'node:child_process'
import { promisify } from 'node:util'
import {
  client,
  phone_of,
  SYNC_URL,
  SyncError
} from '#root/src/files/client.js'
import { login, person_keychain } from '#root/src/sign-on/node/login.js'
import { find_root, use_harness_state } from '#root/src/harness/harness.js'
import { actor_client, actor_url } from '#root/src/harness/actor.js'
import { prepare_actor_state } from '#root/src/harness/state.js'
import { person_settings } from '#root/src/settings/environments.js'
import { local_owner, sync_target } from '#root/src/files/target.js'
/* eslint-disable no-await-in-loop -- removes run in the order given */

const SHOWN_DIGITS = 2

const mask = phone =>
  phone ? `${phone.slice(0, 2)}...${phone.slice(-SHOWN_DIGITS)}` : 'nobody'

/** Which sync server a store command reads. */
const source_of = (actor, where) => {
  if (actor) return 'actor'
  return where?.local ? 'local' : 'production'
}

/**
 * Run one signed-in store command. Returns the exit code, or null when the
 * command needs neither.
 * @returns {Promise<number | null>}
 */
const run_store_command = async (
  command,
  rest,
  { print, store, stdout, source, note }
) => {
  if (command === 'whoami') {
    print(
      store.me
        ? `Signed in as ${mask(store.me)}`
        : 'Not signed in; run realness login'
    )
    return null
  }
  if (command === 'ls') {
    for (const name of await store.ls(rest[0] ?? 'can://~/')) print(name)
    if (source) note(`reading ${source}`)
    return null
  }
  if (command === 'walk') {
    const found = await store.walk(rest[0] ?? 'can://~/')
    for (const name of Object.keys(found).sort()) print(name)
    if (source) note(`reading ${source}`)
    return null
  }
  if (command === 'cat') {
    stdout.write(await store.cat(rest[0]))
    if (source) note(`reading ${source}`)
    return null
  }
  if (command === 'cp') {
    print(await store.cp(rest[0], rest[1]))
    return null
  }
  if (command === 'rm') {
    for (const path of rest) await store.rm(path)
    return null
  }
  if (command === 'trash') {
    for (const name of Object.keys(await store.trash(rest[0] ?? null))
      .sort()
      .reverse())
      print(name)
    return null
  }
  if (command === 'restore') {
    const replace = rest.includes('--replace')
    const [name, org = null] = rest.filter(arg => arg !== '--replace')
    print(await store.restore(name, org, { replace }))
    return null
  }
  const [local, remote] = rest.filter(
    arg => !['--deletes', '--dry-run', '--repair'].includes(arg)
  )
  const dry_run = rest.includes('--dry-run')
  const report = await store.sync(local, remote, {
    deletes: rest.includes('--deletes') ? 'all' : 'explained',
    repair: rest.includes('--repair'),
    dry_run
  })
  if (dry_run) print('dry run: nothing written')
  for (const [kind, names] of Object.entries(report)) {
    if (!Array.isArray(names) || !names.length) continue
    const listed =
      (dry_run && kind !== 'unchanged') ||
      ['conflicts', 'kept_both', 'held'].includes(kind)
    print(
      `${kind}: ${names.length}${listed ? `\n  ${names.join('\n  ')}` : ''}`
    )
  }
  return report.conflicts.length ? 1 : 0
}

/**
 * Keep the old store operations available through the single product entry.
 * @param {string[]} args
 * @param {object} [options]
 * @param {boolean} [options.actor]
 * @param {string | null} [options.root]
 * @param {() => Promise<string | null>} [options.get_token] A fixed sign-in; otherwise the target's
 * @param {() => Promise<{ local: boolean, url: string, get_token: () => Promise<string | null> }>} [options.target]
 * @param {string} [options.service_url]
 * @param {() => Promise<string>} [options.issue]
 * @param {NodeJS.WriteStream & { fd: 1 }} [options.stdout]
 * @param {NodeJS.WriteStream & { fd: 2 }} [options.stderr]
 */
export const run_store = async (
  args,
  {
    actor = false,
    root: root_option,
    get_token,
    target = get_token
      ? () => Promise.resolve({ local: false, url: SYNC_URL, get_token })
      : sync_target,
    service_url,
    issue,
    stdout = process.stdout,
    stderr = process.stderr
  } = {}
) => {
  let root = root_option
  const [command, ...rest] = args
  const print = text => stdout.write(`${text}\n`)
  const sign_on = process.env.SIGN_ON_URL ?? person_settings.public_url
  if (
    ![
      'login',
      'logout',
      'whoami',
      'ls',
      'walk',
      'cat',
      'cp',
      'rm',
      'trash',
      'restore',
      'sync'
    ].includes(command)
  ) {
    stderr.write(
      'usage: realness login|logout|whoami|ls|walk|cat|cp|rm|trash|restore|store sync ...\n       realness restore <day/time/path> [+org] [--replace]\n'
    )
    return 2
  }
  try {
    if (actor && ['login', 'logout'].includes(command))
      throw new Error('actors use halo-issued passes')
    const where = actor ? null : await target()
    if (['login', 'logout'].includes(command) && where?.local) {
      print(`Local stack: you are ${mask(local_owner())}. Nothing to sign.`)
      return 0
    }
    if (command === 'login') {
      print(`Opening ${sign_on}/sign-on in your browser.`)
      const { id_token } = await login({
        sign_on,
        tell: print,
        open: url => promisify(exec_file)('open', [url])
      })
      print(`Signed in as ${mask(phone_of(id_token))}. The keychain holds it.`)
      return 0
    }
    if (command === 'logout') {
      await person_keychain.remove()
      print('Signed out; the keychain entry is gone.')
      return 0
    }
    if (!actor)
      try {
        root ??= find_root()
      } catch {
        root = null
      }

    let store
    if (actor) {
      const actor_root = root ?? '/realness'
      const actor_state = await prepare_actor_state(actor_root)
      ;({ store } = await actor_client({
        url: service_url ?? (await actor_url(actor_root, actor_state)),
        state: actor_state,
        issue
      }))
    } else {
      if (!where) throw new Error('no sync target')
      const token = await where.get_token()
      store = client({
        url: service_url ?? where.url,
        token,
        state: root ? use_harness_state(root) : undefined
      })
    }
    return (
      (await run_store_command(command, rest, {
        print,
        store,
        stdout,
        source: source_of(actor, where),
        note: text => stderr.write(`${text}\n`)
      })) ?? 0
    )
  } catch (error) {
    const hints = {
      401: 'sign in again: TOKEN is missing, expired, or from another project',
      403: 'not yours to touch',
      404: 'not found'
    }
    stderr.write(
      `${
        error instanceof SyncError
          ? `${error.message}${hints[error.status] ? ` - ${hints[error.status]}` : ''}`
          : error.message
      }\n`
    )
    return 1
  }
}
