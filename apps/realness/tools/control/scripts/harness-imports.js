#!/usr/bin/env node
import {
  readdirSync as readdir_sync,
  readFileSync as read_file_sync
} from 'node:fs'
import { createRequire as create_require } from 'node:module'
import { join } from 'node:path'

const SKIPPED = new Set(['node_modules', 'runtime', 'agent', 'artifacts'])
const IMPORT = /^\s*import[^'"]*['"](realness\/[^'"]+)['"]/gm

/** @param {string} dir @returns {string[]} */
const code_files = dir =>
  readdir_sync(dir, { withFileTypes: true }).flatMap(entry => {
    if (SKIPPED.has(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return code_files(path)
    if (!entry.name.endsWith('.js') || entry.name.endsWith('.test.js'))
      return []
    return [path]
  })

/**
 * The `realness/...` imports under a harness `.pi` that do not resolve.
 * @param {string} pi_dir
 * @returns {{ file: string, specifier: string }[]}
 */
export const missing_imports = pi_dir =>
  code_files(pi_dir).flatMap(file => {
    const text = read_file_sync(file, 'utf8')
    const require = create_require(file)
    return [...text.matchAll(IMPORT)].flatMap(([, specifier]) => {
      try {
        require.resolve(specifier)
        return []
      } catch {
        return [{ file, specifier }]
      }
    })
  })

if (import.meta.url === `file://${process.argv[1]}`) {
  const missing = missing_imports(process.argv[2] ?? '.pi')
  for (const { file, specifier } of missing)
    console.error(`${file}: ${specifier} does not resolve`)
  process.exit(missing.length ? 1 : 0)
}
