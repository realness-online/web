/**
 * a5: the files that wait in a person's quarantine, and their verdicts. The
 * sync server lists them on `quarantine/Waiting.html`; the person approves
 * or rejects each one.
 */
import { read_items } from '#root/lib/items.js'

/** The event the Waiting list sends with its new count. */
export const WAITING_COUNT = 'realness-waiting-count'

/** Tell the page how many files wait now. */
const announce_count = (/** @type {number} */ count) =>
  globalThis.dispatchEvent(new CustomEvent(WAITING_COUNT, { detail: count }))

/** Sources keep their own count, and the page hears the combined total. */
const waiting_sources = new Map()

/**
 * Tell the page how many items one queue waits with; an empty queue stops counting.
 * @param {string} source
 * @param {number} count
 */
export const announce_source = (source, count) => {
  if (count) waiting_sources.set(source, count)
  else waiting_sources.delete(source)
  announce_count([...waiting_sources.values()].reduce((sum, n) => sum + n, 0))
}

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

/** Conflicts found further apart than this start a new group. */
const BURST = 1_800_000

const SESSION_NAME = /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/

/**
 * What one conflicted file is, in words a person knows: a chat, a plan, a
 * page, or a copy left by an earlier conflict.
 * @param {string} path
 * @returns {{ topic: string, name: string }}
 */
export const describe_file = path => {
  const parts = path.split('/')
  const file = parts.at(-1) ?? path
  const bare = file.replace(/(\.conflict)+/, '').replace(/\.[^.]+$/, '')
  if (/\.conflict\./.test(file))
    return { topic: 'leftover copies', name: `Leftover copy of ${bare}` }
  const session = SESSION_NAME.exec(file)
  if (parts.includes('Sessions') && session) {
    const [, day, hour, minute, second] = session
    const started = new Date(`${day}T${hour}:${minute}:${second}Z`)
    return {
      topic: 'chats',
      name: `Chat from ${started.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      })}`
    }
  }
  const projects = parts.indexOf('Projects')
  if (projects >= 0 && parts.length > projects + 2) {
    const plan = parts[projects + 1].replaceAll('-', ' ')
    return {
      topic: plan,
      name: bare === 'index' ? `${plan} plan` : `${plan} ${bare}`
    }
  }
  return { topic: bare, name: bare }
}

/**
 * Conflicts grouped by the burst of syncing that made them, newest first.
 * Each group is named for the work it touched.
 * @param {Record<string, string>[]} conflicts
 */
export const group_conflicts = conflicts => {
  const sorted = [...conflicts].sort((a, b) =>
    String(a.found).localeCompare(String(b.found))
  )
  /** @type {{ key: string, found: string, name: string, conflicts: Record<string, string>[] }[]} */
  const groups = []
  for (const conflict of sorted) {
    const last = groups.at(-1)
    const gap = last ? Date.parse(conflict.found) - Date.parse(last.found) : 0
    if (last && gap <= BURST) {
      last.conflicts.push(conflict)
      last.found = conflict.found
    } else
      groups.push({
        key: conflict.found,
        found: conflict.found,
        name: '',
        conflicts: [conflict]
      })
  }
  for (const group of groups) {
    /** @type {Map<string, number>} */
    const topics = new Map()
    for (const { file } of group.conflicts) {
      const { topic } = describe_file(file)
      topics.set(topic, (topics.get(topic) ?? 0) + 1)
    }
    const words = [...topics].map(([topic, count]) => {
      if (topic !== 'chats') return topic
      return count === 1 ? 'a chat' : `${count} chats`
    })
    const name = words.join(', ')
    group.name = name.charAt(0).toUpperCase() + name.slice(1)
  }
  return groups.reverse()
}

/** @param {number} count @param {string} word */
const lines_word = (count, word = 'line') =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * What happened to one conflicted file, in plain words, and the choices that
 * fit it. The first choice is the best one; `loses` names what it throws away,
 * empty when nothing is lost.
 * @param {Record<string, string>} conflict
 * @returns {{ situation: string, choices: { choice: string, label: string, loses: string }[] }}
 */
export const advise = conflict => {
  const mine = Number(conflict.mine_only)
  const theirs = Number(conflict.theirs_only)
  if (/\.conflict\./.test(conflict.file.split('/').at(-1) ?? ''))
    return {
      situation: 'An extra copy left by an earlier conflict.',
      choices: [
        { choice: 'delete', label: 'Delete the extra copies', loses: '' }
      ]
    }
  if (conflict.mine_size === '')
    return {
      situation: 'You deleted this on the Mac. The cloud still has it.',
      choices: [
        { choice: 'delete', label: 'Leave it deleted', loses: '' },
        { choice: 'theirs', label: 'Bring it back', loses: '' }
      ]
    }
  if (conflict.mine_only === undefined || conflict.mine_only === '')
    return {
      situation: 'Both copies changed.',
      choices: [
        { choice: 'both', label: 'Keep both as two files', loses: '' },
        { choice: 'mine', label: 'Keep the Mac copy', loses: 'the cloud copy' },
        { choice: 'theirs', label: 'Use the cloud copy', loses: 'the Mac copy' }
      ]
    }
  if (!mine && !theirs)
    return {
      situation: 'Both copies hold the same lines.',
      choices: [{ choice: 'mine', label: 'Remove the duplicate', loses: '' }]
    }
  if (!theirs)
    return {
      situation: `The Mac copy has everything, plus ${lines_word(mine)} more.`,
      choices: [{ choice: 'mine', label: 'Keep the Mac copy', loses: '' }]
    }
  if (!mine)
    return {
      situation: `The cloud copy has everything, plus ${lines_word(theirs)} more.`,
      choices: [{ choice: 'theirs', label: 'Use the cloud copy', loses: '' }]
    }
  return {
    situation: `Both changed: ${lines_word(mine)} only on the Mac, ${lines_word(theirs)} only in the cloud.`,
    choices: [
      { choice: 'both', label: 'Keep both as two files', loses: '' },
      {
        choice: 'mine',
        label: 'Keep the Mac copy',
        loses: `${lines_word(theirs)} from the cloud`
      },
      {
        choice: 'theirs',
        label: 'Use the cloud copy',
        loses: `${lines_word(mine)} from the Mac`
      }
    ]
  }
}

/**
 * What a choice did, to show once it is done.
 * @param {string} choice
 */
export const done_text = choice =>
  ({
    mine: 'Kept the Mac copy. The cloud now matches it.',
    theirs: 'The Mac now has the cloud copy.',
    both: 'Kept both. The cloud copy sits beside it as its own file.',
    delete: 'Deleted from the Mac and the cloud.'
  })[choice] ?? ''
