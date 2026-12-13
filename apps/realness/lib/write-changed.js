import {
  existsSync as exists_sync,
  readFileSync as read_file_sync,
  writeFileSync as write_file_sync
} from 'node:fs'

/**
 * Write text only when the file holds something else, so a watcher sees no change.
 * @param {string} file_path
 * @param {string} text
 * @returns {boolean} true when the file was written
 */
export const write_changed = (file_path, text) => {
  if (exists_sync(file_path) && read_file_sync(file_path, 'utf8') === text)
    return false
  write_file_sync(file_path, text)
  return true
}
