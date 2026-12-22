import assert from 'node:assert/strict'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  rmSync as rm_sync,
  symlinkSync as symlink_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { missing_imports } from '#root/tools/control/scripts/harness-imports.js'

const app = fileURLToPath(new URL('../..', import.meta.url))

const harness = link => {
  const root = mkdtemp_sync(join(tmpdir(), 'harness-imports-'))
  const pi = join(root, '.pi')
  mkdir_sync(join(pi, 'extensions/gates'), { recursive: true })
  mkdir_sync(join(pi, 'node_modules'), { recursive: true })
  write_file_sync(
    join(pi, 'extensions/gates/decide.js'),
    "import { approve_text } from 'realness/dashboard/gates'\n"
  )
  symlink_sync(link, join(pi, 'node_modules/realness'))
  return { root, pi }
}

test('a harness whose realness link reaches the app resolves every import', () => {
  const { root, pi } = harness(app)
  assert.deepEqual(missing_imports(pi), [])
  rm_sync(root, { recursive: true, force: true })
})

test('a dangling realness link names the import that breaks pi', () => {
  const { root, pi } = harness('../../apps/realness')
  assert.deepEqual(
    missing_imports(pi).map(miss => miss.specifier),
    ['realness/dashboard/gates']
  )
  rm_sync(root, { recursive: true, force: true })
})

test('the real harness resolves its realness imports', () => {
  assert.deepEqual(missing_imports(join(app, '../../.pi')), [])
})
