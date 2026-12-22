import { readFile as read_file, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { item_html, read_item, read_items } from '#root/lib/items.js'
import { only_lines } from '#root/lib/only-lines.js'
import { write_whole } from './whole.js'

const LEDGER = 'conflicts.html'
const CONFLICT_ITEM =
  /<article\b[^>]*itemtype="\/sync-conflict">[\s\S]*?<\/article>\n?/g

const HEAD = `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Sync conflicts</title></head>
<body><main>
<h1 itemprop="name">Sync conflicts</h1>
`

const TAIL = `</main></body>
</html>
`

/** The conflict ledger beside the Mac's sync record. */
export const conflicts_path = state => join(state, LEDGER)

/**
 * Unresolved conflicts, newest first, with duplicate ledger lines collapsed.
 * @param {string} html
 * @returns {Record<string, string>[]}
 */
export const read_conflicts = html => {
  const by_file = new Map()
  for (const item of read_items(html, 'sync-conflict')) {
    if (item.resolution || !item.file || !item.copy) continue
    const key = `${item.file}\n${item.copy}`
    const held = by_file.get(key)
    if (!held || String(item.found ?? '') > String(held.found ?? ''))
      by_file.set(key, item)
  }
  return [...by_file.values()].sort((a, b) =>
    String(b.found ?? '').localeCompare(String(a.found ?? ''))
  )
}

/**
 * The unresolved conflicts in the Mac's ledger.
 * @param {string} state
 * @returns {Promise<Record<string, string>[]>}
 */
export const load_conflicts = async state =>
  read_conflicts(await read_file(conflicts_path(state), 'utf8').catch(() => ''))

/**
 * Each conflict with the size of its Mac and cloud copies and how many lines
 * each holds that the other does not, so a person sees what differs. A
 * conflict whose cloud copy is gone has nothing left to decide.
 * @param {string} root
 * @param {Record<string, string>[]} conflicts
 * @returns {Promise<Record<string, string>[]>}
 */
export const with_sizes = async (root, conflicts) => {
  const read = path =>
    read_file(local_path(root, path), 'utf8').catch(() => null)
  const sides = await Promise.all(
    conflicts.map(async conflict => {
      try {
        const [mine, theirs] = await Promise.all([
          read(conflict.file),
          read(conflict.copy)
        ])
        if (theirs === null) return null
        const only = only_lines(mine ?? '', theirs)
        return {
          ...conflict,
          mine_size: mine === null ? '' : String(Buffer.byteLength(mine)),
          theirs_size: String(Buffer.byteLength(theirs)),
          mine_only: String(only.mine.length),
          theirs_only: String(only.theirs.length)
        }
      } catch {
        return null
      }
    })
  )
  return sides.flatMap(side => (side ? [side] : []))
}

/** @param {Record<string, string>[]} conflicts */
export const conflicts_html = conflicts =>
  `${HEAD}${conflicts
    .map(conflict => item_html('sync-conflict', conflict))
    .join('')}${TAIL}`

/**
 * The Mac and cloud texts of one conflict, for the person to read before
 * deciding.
 * @param {{ root: string, file: string, copy: string }} options
 */
export const conflict_texts = async ({ root, file, copy }) => {
  const read = async path =>
    (await read_file(local_path(root, path), 'utf8').catch(() => '')) ?? ''
  return {
    mine: await read(file),
    theirs: await read(copy)
  }
}

/**
 * One path inside the harness root, refusing anything that leaves it.
 * @param {string} root
 * @param {string} path
 */
const local_path = (root, path) => {
  if (
    typeof path !== 'string' ||
    !path ||
    path.startsWith('/') ||
    path.split('/').some(part => part === '' || part === '..')
  )
    throw new Error('conflict path leaves the harness')
  const base = resolve(root)
  const full = resolve(base, ...path.split('/'))
  if (full !== base && !full.startsWith(`${base}${sep}`))
    throw new Error('conflict path leaves the harness')
  return full
}

/**
 * Resolve one conflict: keep the Mac copy, replace it with the cloud copy,
 * keep both, or delete both. The ledger marks the choice so the page stops showing it.
 * @param {{ state: string, root: string, file: string, copy: string, choice: string, found?: string | null }} options
 * @returns {Promise<boolean>} false when that conflict is no longer listed
 */
export const resolve_conflict = async ({
  state,
  root,
  file,
  copy,
  choice,
  found = null
}) => {
  if (!['mine', 'theirs', 'both', 'delete'].includes(choice)) return false
  const ledger = conflicts_path(state)
  const page = await read_file(ledger, 'utf8').catch(() => '')
  const keep_copy = local_path(root, copy)
  const keep_file = local_path(root, file)
  if (!page) return false
  const matches = read_conflicts(page).filter(
    item => item.file === file && item.copy === copy
  )
  if (!matches.length) return false
  if (found !== null && !matches.some(item => item.found === found))
    return false
  if (choice === 'theirs') {
    const theirs = await read_file(keep_copy, 'utf8').catch(() => null)
    if (theirs === null) return false
    await write_whole(keep_file, theirs)
  }
  if (choice !== 'both') await rm(keep_copy, { force: true })
  if (choice === 'delete') await rm(keep_file, { force: true })
  const at = new Date().toISOString()
  let marked = false
  const next = page.replace(CONFLICT_ITEM, match => {
    const item = read_item(match, 'sync-conflict')
    if (!item || item.resolution || item.file !== file || item.copy !== copy)
      return match
    marked = true
    return item_html('sync-conflict', {
      ...item,
      resolution: choice,
      resolved: at
    })
  })
  if (!marked) return false
  await write_whole(ledger, next)
  return true
}
