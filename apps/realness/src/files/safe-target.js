/* eslint-disable no-await-in-loop -- each parent path is checked before its child */
import { lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { unsafe_part } from '#root/lib/path-parts.js'

/** Refuse traversal and links before a remote file can replace local bytes. */
export const safe_target = async (root, name) => {
  const parts = name.split('/')
  if (parts.some(unsafe_part)) throw new Error(`unsafe sync path: ${name}`)
  let target = resolve(root)
  for (const part of ['', ...parts]) {
    if (part) target = join(target, part)
    const info = await lstat(target).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (info?.isSymbolicLink()) throw new Error(`target is a link: ${target}`)
  }
}
