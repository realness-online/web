import assert from 'node:assert/strict'
import { spawnSync as spawn_sync } from 'node:child_process'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { it } from 'node:test'

const root = resolve(import.meta.dirname, '../../../..')
const check = (context, files) => {
  const parent = join(root, 'artifacts/realness/inner-plans-check')
  mkdir_sync(parent, { recursive: true })
  const fixture = mkdtemp_sync(join(parent, 'fixture-'))
  context.after(() => rm_sync(fixture, { recursive: true, force: true }))
  for (const [file, text] of Object.entries(files)) {
    mkdir_sync(join(fixture, file, '..'), { recursive: true })
    write_file_sync(join(fixture, file), text)
  }
  return spawn_sync(process.execPath, [join(root, '.pi/bin/checks/inner-plans.js')], {
    cwd: fixture,
    encoding: 'utf8'
  })
}

it('passes when the parent links each inner plan', context => {
  const result = check(context, {
    'vault/Projects/art/index.md': '- [Poster 4](poster-4/index.md)\n',
    'vault/Projects/art/poster-4/index.md': '# Poster 4\n',
    'orgs/+team/Projects/b/index.md': '# B\n'
  })
  assert.equal(result.status, 0)
})

it('fails when an inner plan is missing from its parent', context => {
  const result = check(context, {
    'vault/Projects/art/index.md': '# Art\n',
    'vault/Projects/art/poster-4/index.md': '# Poster 4\n'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /art\/index\.md does not link poster-4\/index\.md/)
})

it('checks plans inside inner plans', context => {
  const result = check(context, {
    'orgs/+team/Projects/a/index.md': '[In](in/index.md)\n',
    'orgs/+team/Projects/a/in/index.md': '# In\n',
    'orgs/+team/Projects/a/in/deep/index.md': '# Deep\n'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /in\/index\.md does not link deep\/index\.md/)
})
