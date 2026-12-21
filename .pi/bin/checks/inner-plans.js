#!/usr/bin/env node
import { existsSync as exists_sync, readdirSync as readdir_sync, readFileSync as read_file_sync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()

/** @param {string} folder */
const plans_folders = folder =>
  exists_sync(folder)
    ? readdir_sync(folder, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && exists_sync(join(folder, entry.name, 'index.md')))
        .map(entry => join(folder, entry.name))
    : []

/**
 * Each plan folder's inner plans, and whether its index.md links each one.
 * @param {string} plan
 * @returns {string[]}
 */
const unlisted = plan => {
  const text = read_file_sync(join(plan, 'index.md'), 'utf8')
  const inner = plans_folders(plan)
  const missing = inner
    .filter(child => !text.includes(`](${relative(plan, child)}/index.md)`))
    .map(child => `${relative(root, join(plan, 'index.md'))} does not link ${relative(plan, child)}/index.md`)
  return [...missing, ...inner.flatMap(unlisted)]
}

const orgs = join(root, 'orgs')
const sections = [
  join(root, 'vault/Projects'),
  ...(exists_sync(orgs) ? readdir_sync(orgs).map(name => join(orgs, name, 'Projects')) : [])
]
const problems = sections.flatMap(plans_folders).flatMap(unlisted)

if (problems.length) {
  process.stderr.write(`${problems.join('\n')}\nLink each inner plan from its parent plan.\n`)
  process.exit(1)
}
process.stdout.write('every inner plan is linked from its parent\n')
