import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  chmodSync as chmod_sync,
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fix, fixer_for } from '../../harness/auto-fix.js'

const scratch = () => {
  const root = resolve(import.meta.dirname, '../../../../artifacts/auto-fix-test')
  mkdir_sync(root, { recursive: true })
  return mkdtemp_sync(join(root, 'case-'))
}

const vp_project = dir => {
  mkdir_sync(join(dir, 'node_modules/.bin'), { recursive: true })
  mkdir_sync(join(dir, 'src'))
  write_file_sync(join(dir, 'node_modules/.bin/vp'), '')
  write_file_sync(join(dir, 'vite.config.js'), '')
  write_file_sync(join(dir, '.git'), '')
}

it('a project with vp and a Vite config checks code with vp from its own root', t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  vp_project(dir)
  const fixer = fixer_for(join(dir, 'src/a.vue'))
  assert.equal(fixer?.tool, 'vp')
  assert.equal(fixer?.cwd, dir)
  assert.deepEqual(fixer?.steps[0][1], ['check', '--fix'])
})

it('text in a vp project is formatted with vp fmt, never prettier', t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  vp_project(dir)
  const fixer = fixer_for(join(dir, 'src/notes.md'))
  assert.equal(fixer?.tool, 'vp fmt')
  assert.equal(fixer?.steps[0][1][0], 'fmt')
})

it('text outside a vp project is left alone', t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  write_file_sync(join(dir, '.git'), '')
  assert.equal(fixer_for(join(dir, 'notes.md')), null)
})

it('python is fixed and formatted with ruff', () => {
  const fixer = fixer_for('/project/tool.py')
  assert.equal(fixer?.tool, 'ruff')
  assert.equal(fixer?.steps.length, 2)
})

it('installed ESLint without a config is skipped, never run', async t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  mkdir_sync(join(dir, 'node_modules/.bin'), { recursive: true })
  write_file_sync(join(dir, 'node_modules/.bin/eslint'), '')
  write_file_sync(join(dir, '.git'), '')
  write_file_sync(join(dir, 'a.js'), '')
  assert.equal(fixer_for(join(dir, 'a.js')), null)
  assert.deepEqual(await fix([join(dir, 'a.js')]), { total: 0, changed: [], failed: [] })
})

it('an ESLint config without a local ESLint is skipped instead of downloaded', t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  write_file_sync(join(dir, 'eslint.config.js'), '')
  assert.equal(fixer_for(join(dir, 'a.js')), null)
})

it('files under node_modules or missing files are never fixed', async t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  vp_project(dir)
  write_file_sync(join(dir, 'node_modules/x.js'), '')
  assert.deepEqual(await fix([join(dir, 'node_modules/x.js'), join(dir, 'src/gone.js')]), {
    total: 0,
    changed: [],
    failed: []
  })
})

it('an ESLint config with a local ESLint fixes from its own project root', t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  mkdir_sync(join(dir, 'node_modules/.bin'), { recursive: true })
  write_file_sync(join(dir, 'node_modules/.bin/eslint'), '')
  write_file_sync(join(dir, 'eslint.config.js'), '')
  write_file_sync(join(dir, '.git'), '')
  const fixer = fixer_for(join(dir, 'a.js'))
  assert.equal(fixer?.tool, 'eslint')
  assert.equal(fixer?.cwd, dir)
  assert.deepEqual(fixer?.steps, [
    [join(dir, 'node_modules/.bin/eslint'), ['--fix', '--no-error-on-unmatched-pattern']]
  ])
})

/** A vp stand-in: `body` runs once with every file it was given. */
const fake_vp = (dir, body) => {
  vp_project(dir)
  write_file_sync(join(dir, 'node_modules/.bin/vp'), `#!/bin/sh\n${body}\n`)
  chmod_sync(join(dir, 'node_modules/.bin/vp'), 0o755)
}

it('a fixer that rewrites files counts them as changed', async t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  fake_vp(dir, 'for f in "$@"; do [ -f "$f" ] && printf "// fixed\\n" >> "$f"; done')
  const file = join(dir, 'src/a.js')
  write_file_sync(file, 'const a = 1\n')
  const result = await fix([file])
  assert.deepEqual(result, { total: 1, changed: [file], failed: [] })
  assert.match(read_file_sync(file, 'utf8'), /\/\/ fixed\n$/)
})

it('a fixer that fails without rewriting a file is reported, and one that rewrites is not', async t => {
  const dir = scratch()
  t.after(() => rm_sync(dir, { recursive: true, force: true }))
  fake_vp(dir, 'exit 1')
  const file = join(dir, 'src/a.js')
  write_file_sync(file, 'const a = 1\n')
  assert.deepEqual(await fix([file]), { total: 1, changed: [], failed: ['vp (1)'] })

  const other = scratch()
  t.after(() => rm_sync(other, { recursive: true, force: true }))
  fake_vp(other, 'for f in "$@"; do [ -f "$f" ] && printf "// fixed\\n" >> "$f"; done\nexit 1')
  const rewritten = join(other, 'src/b.js')
  write_file_sync(rewritten, 'const b = 2\n')
  assert.deepEqual(await fix([rewritten]), { total: 1, changed: [rewritten], failed: [] })
})
