/**
 * s1: a note saved on disk reaches an open view. The watcher tells every open
 * page and the graph which path changed.
 */
import { existsSync as exists_sync, watch } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const NOTE = '.md'
/** How long edits settle before one event. */
const SETTLE_MS = 300

/**
 * Watch a vault folder. A saved or deleted note sends one event within `wait`
 * ms of the edit settling.
 * @param {{ dir: string, owner: string, events: { send: (path: string) => void }, wait?: number, on_note?: (key: string) => void, log?: (line: string) => void }} options
 * @returns {{ close: () => void }}
 */
export const watch_vault_disk = ({
  dir,
  owner,
  events,
  wait = SETTLE_MS,
  on_note = () => {},
  log = () => {}
}) => {
  const timers = new Map()
  const settle = async file => {
    const path = relative(dir, join(dir, file)).split(sep).join('/')
    if (!path.endsWith(NOTE)) return
    const info = await stat(join(dir, path)).catch(() => null)
    events.send(vault_path(owner, path))
    on_note(`people/${owner}/vault/${path}`)
    log(`${info ? 'changed' : 'dropped'} ${path}`)
  }
  const watcher = watch(dir, { recursive: true }, (_, file) => {
    if (!file || !file.endsWith(NOTE) || file.split(sep).includes('Sessions'))
      return
    clearTimeout(timers.get(file))
    timers.set(
      file,
      setTimeout(() => {
        timers.delete(file)
        settle(file).catch(error => log(`watch failed: ${error.message}`))
      }, wait)
    )
  })
  return {
    close: () => {
      for (const timer of timers.values()) clearTimeout(timer)
      watcher.close()
    }
  }
}

/**
 * Watch shared org folders on disk. A moved or saved org plan, members page,
 * or rights page asks the graph to rebuild.
 * @param {{ dir: string, wait?: number, on_note?: (key: string) => void, log?: (line: string) => void }} options
 * @returns {{ close: () => void }}
 */
export const watch_orgs_disk = ({
  dir,
  wait = SETTLE_MS,
  on_note = () => {},
  log = () => {}
}) => {
  if (!exists_sync(dir)) return { close: () => {} }
  const timers = new Map()
  const settle = file => {
    const path = relative(dir, join(dir, file)).split(sep).join('/')
    if (
      !/^[^/]+\/(?:Archive\/)?Projects\/.*\.md$/.test(path) &&
      !/^[^/]+\/(?:members|rights)\.html$/.test(path)
    )
      return
    on_note(`orgs/${path}`)
  }
  const watcher = watch(dir, { recursive: true }, (_, file) => {
    if (!file) return
    clearTimeout(timers.get(file))
    timers.set(
      file,
      setTimeout(() => {
        timers.delete(file)
        try {
          settle(file)
        } catch (error) {
          log(`org watch failed: ${error.message}`)
        }
      }, wait)
    )
  })
  return {
    close: () => {
      for (const timer of timers.values()) clearTimeout(timer)
      watcher.close()
    }
  }
}

/**
 * The path sync and the app both name, so an open page can match it against
 * the note it shows.
 * @param {string} owner the vault owner's phone
 * @param {string} path the note's vault-relative path
 * @returns {string}
 */
export const vault_path = (owner, path) => `people/${owner}/vault/${path}`
