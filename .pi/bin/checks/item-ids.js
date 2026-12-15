#!/usr/bin/env node
import {
  closeSync as close_sync,
  existsSync as exists_sync,
  openSync as open_sync,
  readdirSync as readdir_sync,
  readSync as read_sync
} from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()
const HEAD_BYTES = 4096
const ITEM_FILE = /\.(md|html|svg)$/
const FRONT_ID = /^---\n[\s\S]*?^itemid:\s*"?([^"\n]+?)"?\s*$/m
const ROOT_ID = /<(?:html|svg|article)\b[^>]*\bitemid="([^"]+)"/

/** @param {string} path */
const head = path => {
  const file = open_sync(path, 'r')
  const buffer = Buffer.alloc(HEAD_BYTES)
  const size = read_sync(file, buffer, 0, HEAD_BYTES, 0)
  close_sync(file)
  return buffer.toString('utf8', 0, size)
}

/** @param {string} path */
const id_of = path => {
  const text = head(path)
  return (path.endsWith('.md') ? FRONT_ID : ROOT_ID).exec(text)?.[1]
}

/** @type {Map<string, string[]>} */
const ids = new Map()

/** @param {string} directory */
const walk = directory => {
  for (const entry of readdir_sync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'vault') walk(path)
    } else if (ITEM_FILE.test(entry.name)) {
      const id = id_of(path)
      if (id) ids.set(id, [...(ids.get(id) ?? []), relative(root, path)])
    }
  }
}

for (const folder of ['vault', 'orgs']) if (exists_sync(join(root, folder))) walk(join(root, folder))

const shared = [...ids].filter(([, paths]) => paths.length > 1)
if (shared.length) {
  process.stderr.write(
    `${shared.length} itemid(s) shared by more than one file:\n${shared
      .map(([id, paths]) => `${id}\n${paths.map(path => `  ${path}`).join('\n')}`)
      .join('\n')}\n`
  )
  process.exit(1)
}
process.stdout.write(`${ids.size} itemids, each in one file\n`)
