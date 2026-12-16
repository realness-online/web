/**
 * a5: the files that wait in a person's quarantine, and their verdicts. The
 * sync server lists them on `quarantine/Waiting.html`; the person approves
 * or rejects each one.
 */
import { read_items } from '#root/lib/items.js'

/** The event the Waiting list sends with its new count. */
export const WAITING_COUNT = 'realness-waiting-count'

/** Tell the page how many files wait now. */
export const announce_count = (/** @type {number} */ count) =>
  globalThis.dispatchEvent(new CustomEvent(WAITING_COUNT, { detail: count }))

/**
 * @param {string | null} token
 * @returns {Record<string, string>}
 */
const headers = token => (token ? { authorization: `Bearer ${token}` } : {})

/**
 * The changes waiting for `me`, newest first. None when the page is absent.
 * @param {string | null} token
 * @param {string} me as `/+1628...`
 * @returns {Promise<Record<string, string>[]>}
 */
export const load_waiting = async (token, me) => {
  if (!me) return []
  const response = await fetch(
    `/v1/people/${me.slice(1)}/quarantine/Waiting.html`,
    { headers: headers(token) }
  )
  if (!response.ok) return []
  const changes = read_items(await response.text(), 'change')
  const why = await fetch(`/v1/people/${me.slice(1)}/vault/Waiting.html`, {
    headers: headers(token)
  })
  if (!why.ok) return changes
  /** @type {Map<string, string>} */
  const reasons = new Map()
  for (const item of read_items(await why.text(), 'waiting'))
    reasons.set(`${item.path} ${item.at}`, item.reasons)
  return changes.map(change => ({
    ...change,
    reasons: reasons.get(`${change.path} ${change.at}`) ?? ''
  }))
}

/**
 * The text a waiting write holds, to look at before deciding.
 * @param {string | null} token
 * @param {{ held?: string }} change
 * @returns {Promise<string>}
 */
export const held_text = async (token, { held = '' }) => {
  if (!held.startsWith('people/')) return ''
  const response = await fetch(`/v1/${held}`, { headers: headers(token) })
  return response.ok ? response.text() : ''
}

/**
 * Approve or reject one waiting change.
 * @param {string | null} token
 * @param {'approve' | 'reject'} verdict
 * @param {{ path: string, at: string }} change
 * @returns {Promise<boolean>} whether the server took it
 */
export const decide = async (token, verdict, { path, at }) => {
  const response = await fetch(`/v1/quarantine/${verdict}`, {
    method: 'POST',
    headers: { ...headers(token), 'content-type': 'application/json' },
    body: JSON.stringify({ path, at })
  })
  return response.ok
}

/**
 * The unresolved sync conflicts on this Mac, newest first.
 * @param {string | null} token
 * @returns {Promise<Record<string, string>[]>}
 */
export const load_conflicts = async token => {
  const response = await fetch('/v1/conflicts', { headers: headers(token) })
  if (!response.ok) return []
  return read_items(await response.text(), 'sync-conflict')
}

/**
 * Both texts of a conflict, so the person can compare before deciding.
 * @param {string | null} token
 * @param {{ file: string, copy: string }} conflict
 * @returns {Promise<{ mine: string, theirs: string }>}
 */
export const conflict_texts = async (token, { file, copy }) => {
  const query = new URLSearchParams({ file, copy })
  const response = await fetch(`/v1/conflicts/preview?${query}`, {
    headers: headers(token)
  })
  if (!response.ok) return { mine: '', theirs: '' }
  const sides = read_items(await response.text(), 'conflict-side')
  return {
    mine: sides.find(side => side.side === 'mine')?.text ?? '',
    theirs: sides.find(side => side.side === 'theirs')?.text ?? ''
  }
}

/**
 * Resolve one conflict: keep mine, keep theirs, or keep both.
 * @param {string | null} token
 * @param {'mine' | 'theirs' | 'both'} choice
 * @param {{ file: string, copy: string, found: string }} conflict
 * @returns {Promise<boolean>} whether the server took it
 */
export const resolve_conflict = async (
  token,
  choice,
  { file, copy, found }
) => {
  const response = await fetch('/v1/conflicts/resolve', {
    method: 'POST',
    headers: { ...headers(token), 'content-type': 'application/json' },
    body: JSON.stringify({ file, copy, found, choice })
  })
  return response.ok
}

/**
 * The folder a waiting path belongs to: a plan folder, else its top folder.
 * @param {string} path
 */
const folder_of = path => {
  const parts = path.split('/')
  if (parts[0] === 'vault' && parts[1] === 'Projects' && parts.length > 3)
    return parts.slice(0, 3).join('/')
  return parts.length > 1 ? parts.slice(0, -1).join('/') : ''
}

/** Each check's reason, as the person reads it. */
const PLAIN = {
  'the file changed since the actor started':
    "your vault's copy is newer than the actor's",
  'its itemid names someone else': 'the page names another owner',
  'it carries a script': 'the page has a script',
  'this file does not move in': 'this kind of file stays out of a vault',
  'only pages move into the vault': 'only pages come into a vault',
  'code comes back as a patch': 'code comes back as a patch'
}

/**
 * What a group of changes does, in counts a person can read: new and
 * changed files, the kinds of file, and why they wait. Newest write per path.
 * @param {Record<string, string>[]} changes
 */
export const summarize = changes => {
  /** @type {Map<string, Record<string, string>>} */
  const latest = new Map()
  for (const change of changes) latest.set(change.path, change)
  /** @param {string[]} words */
  const counted = words => {
    /** @type {Map<string, number>} */
    const counts = new Map()
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }
  const files = [...latest.values()]
  return {
    added: files.filter(change => change.base === 'new').length,
    changed: files.filter(change => change.base && change.base !== 'new')
      .length,
    kinds: counted(files.map(change => change.path.split('/').at(-1) ?? '')),
    reasons: counted(
      files.flatMap(change =>
        [change.reasons ?? []]
          .flat()
          .map(reason => reason.trim())
          .filter(Boolean)
          .map(reason => PLAIN[reason] ?? reason)
      )
    )
  }
}

/**
 * Waiting changes grouped by who sent them and the folder they touch,
 * newest group first. Each group keeps its changes oldest first, so
 * approving them in order leaves the newest write in place.
 * @param {Record<string, string>[]} changes
 */
export const group_waiting = changes => {
  /** @type {Map<string, { key: string, actor: string, folder: string, name: string, changes: Record<string, string>[], files: number, latest: string, summary?: ReturnType<typeof summarize> }>} */
  const groups = new Map()
  for (const change of changes) {
    const folder = folder_of(change.path)
    const key = `${change.actor} ${folder}`
    const group = groups.get(key) ?? {
      key,
      actor: change.actor,
      folder,
      name: folder
        ? (folder.split('/').at(-1) ?? folder).replaceAll('-', ' ')
        : 'top level',
      changes: [],
      files: 0,
      latest: ''
    }
    group.changes.push(change)
    if (change.at > group.latest) group.latest = change.at
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group.changes.sort((a, b) => a.at.localeCompare(b.at))
    group.files = new Set(group.changes.map(change => change.path)).size
    group.summary = summarize(group.changes)
  }
  return [...groups.values()].sort((a, b) => b.latest.localeCompare(a.latest))
}
