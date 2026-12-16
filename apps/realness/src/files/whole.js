/* eslint-disable no-await-in-loop -- each attribute is read then written by name */
import { execFile as exec_file } from 'node:child_process'
import { randomUUID as random_uuid } from 'node:crypto'
import { chmod, lstat, rename, writeFile as write_file } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(exec_file)
const MODE_MASK = 0o777

/** @param {string} path @returns {Promise<string[]>} */
const xattrs_of = async path => {
  try {
    const { stdout } = await run('xattr', [path])
    return stdout.split('\n').filter(Boolean)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

/** @param {string} from @param {string} to */
const copy_xattrs = async (from, to) => {
  for (const name of await xattrs_of(from)) {
    const { stdout } = await run('xattr', ['-px', name, from])
    await run('xattr', ['-wx', name, stdout.trim(), to])
  }
}

/**
 * a1: write a file whole. The bytes land in a temp file beside the target,
 * which is renamed over it, so a reader sees the old file or the new one.
 * A failed write leaves the old file and a `.tmp` that sync skips.
 * @param {string} path @param {string | Buffer} bytes
 */
export const write_whole = async (path, bytes) => {
  const old = await lstat(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (old?.isSymbolicLink()) throw new Error(`target is a link: ${path}`)
  const temp = join(dirname(path), `${random_uuid()}.tmp`)
  await write_file(temp, bytes)
  if (old?.isFile()) {
    await chmod(temp, old.mode & MODE_MASK)
    await copy_xattrs(path, temp)
  }
  await rename(temp, path)
}
