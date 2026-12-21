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
  const parent = join(root, 'artifacts/realness/item-ids-check')
  mkdir_sync(parent, { recursive: true })
  const fixture = mkdtemp_sync(join(parent, 'fixture-'))
  context.after(() => rm_sync(fixture, { recursive: true, force: true }))
  for (const [file, text] of Object.entries(files)) {
    mkdir_sync(join(fixture, file, '..'), { recursive: true })
    write_file_sync(join(fixture, file), text)
  }
  return spawn_sync(process.execPath, [join(root, '.pi/bin/checks/item-ids.js')], {
    cwd: fixture,
    encoding: 'utf8'
  })
}

const note = id => `---\nitemid: "${id}"\n---\n\n# Note\n`
const poster = id => `<svg itemscope itemid="${id}"></svg>`

it('passes when every itemid is in one file', context => {
  const result = check(context, {
    'vault/Projects/a.md': note('/+1/projects/1'),
    'orgs/+team/Projects/b.md': note('/+1/projects/2'),
    'vault/Thoughts/c.svg': poster('/+1/posters/3')
  })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /3 itemids/)
})

it('fails on a plan copied into an org with its itemid', context => {
  const result = check(context, {
    'vault/Projects/a/index.md': note('/+1/projects/1'),
    'orgs/+team/Projects/a/index.md': note('/+1/projects/1')
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /vault\/Projects\/a\/index\.md/)
  assert.match(result.stderr, /orgs\/\+team\/Projects\/a\/index\.md/)
})

it('fails on a poster version that kept its source itemid', context => {
  const result = check(context, {
    'vault/Thoughts/p.svg': poster('/+1/posters/9'),
    'vault/Projects/x/p-cut.svg': poster('/+1/posters/9')
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /p-cut\.svg/)
})
