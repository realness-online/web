/**
 * vlt1: `realness vault search <words> [--limit N] [--json]` and
 * `realness vault note <path> [--json]`. q4: `realness vault sessions <words>`
 * finds sessions other people shared, on the sync server. k6:
 * `realness vault remember <params json>` asks sync's remember. Inside an actor the vault stays on
 * the Mac; this asks the Mac's sync, with the actor's own harness pass.
 */
import { actor_url } from '#root/src/harness/actor.js'
import { door_pass } from '#root/src/harness/recover.js'
import { LIMIT_DEFAULT } from '#root/src/sync/vault.js'
import { HTTP } from '#root/lib/http.js'
import { read_item, read_items } from '#root/lib/items.js'

const USAGE =
  'usage: realness vault search <words> [--limit N] | sessions <words> [--limit N] | note <path> | remember <params json>'

const ROUTES = {
  search: 'v1/vault/search',
  sessions: 'v1/sessions',
  note: 'v1/vault/note',
  remember: 'v1/remember'
}

/**
 * @param {string[]} args
 * @param {{ stdout?: NodeJS.WritableStream, fetcher?: typeof fetch, url?: () => Promise<string>, issue?: () => Promise<string> }} [options]
 */
export const run_vault = async (
  args,
  {
    stdout = process.stdout,
    fetcher = fetch,
    url = () => actor_url(),
    issue = () => door_pass('harness-pass')
  } = {}
) => {
  const json = args.includes('--json')
  const limit_at = args.indexOf('--limit')
  const limit = limit_at === -1 ? LIMIT_DEFAULT : Number(args[limit_at + 1])
  const words = args.filter(
    (arg, i) =>
      arg !== '--json' &&
      (limit_at === -1 || (i !== limit_at && i !== limit_at + 1))
  )
  const [verb, ...rest] = words
  const text = rest.join(' ').trim()
  if (!Object.hasOwn(ROUTES, verb) || !text) throw new Error(USAGE)
  const address = new URL(ROUTES[verb], `${(await url()).replace(/\/$/, '')}/`)
  if (verb === 'remember') {
    const answer = await fetcher(address, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${await issue()}`
      },
      body: JSON.stringify(JSON.parse(text))
    })
    if (!answer.ok) throw new Error(`vault remember: HTTP ${answer.status}`)
    const { text: said = '', details = {} } = await answer.json()
    stdout.write(
      json ? `${JSON.stringify({ text: said, details })}\n` : `${said}\n`
    )
    return 0
  }
  if (verb !== 'note') {
    address.searchParams.set('q', text)
    address.searchParams.set('limit', String(limit))
  } else address.searchParams.set('path', text)
  const response = await fetcher(address, {
    headers: { authorization: `Bearer ${await issue()}` }
  })
  if (response.status === HTTP.NOT_FOUND)
    throw new Error(
      verb === 'note' ? `no note at ${text}` : 'this sync has no vault'
    )
  if (!response.ok) throw new Error(`vault ${verb}: HTTP ${response.status}`)
  const page = await response.text()
  if (verb === 'note') {
    const note = read_item(page, 'note')
    stdout.write(json ? `${JSON.stringify(note)}\n` : (note?.text ?? ''))
    return 0
  }
  if (verb === 'sessions') {
    const sessions = read_items(page, 'page').map(({ path }) => path)
    stdout.write(
      json
        ? `${JSON.stringify({ sessions })}\n`
        : sessions.map(path => `${path}\n`).join('') || 'no sessions match\n'
    )
    return 0
  }
  const notes = read_items(page, 'hit')
  stdout.write(
    json
      ? `${JSON.stringify({ notes })}\n`
      : notes.map(note => `${note.path}\n  ${note.text}\n`).join('') ||
          'no notes match\n'
  )
  return 0
}
