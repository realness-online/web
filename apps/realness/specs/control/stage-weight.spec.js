import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'
import { out_path } from '#root/lib/output.js'

const project = new URL('../../', import.meta.url).pathname
const CACHES = /(^|\/)(target|venv|\.venv|__pycache__|\.pytest_cache|\.git)\//

it('the halo stage leaves build caches behind', () => {
  const scratch = out_path('halo-stages')
  mkdirSync(scratch, { recursive: true })
  const stage = mkdtempSync(join(scratch, 'weight-'))
  try {
    execFileSync(process.execPath, [
      join(project, 'tools/control/scripts/stage.js'),
      'halo',
      stage
    ])
    const listing = execFileSync('find', ['.', '-type', 'd'], {
      cwd: stage,
      encoding: 'utf8'
    })
    const caches = listing.split('\n').filter(dir => CACHES.test(`${dir}/`))
    assert.deepEqual(caches, [])
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
})

it('the halo stage ships only files git keeps', () => {
  const probe = join(project, 'server/halo/._probe')
  writeFileSync(probe, 'ignored by git')
  const scratch = out_path('halo-stages')
  mkdirSync(scratch, { recursive: true })
  const stage = mkdtempSync(join(scratch, 'kept-'))
  try {
    execFileSync(process.execPath, [
      join(project, 'tools/control/scripts/stage.js'),
      'halo',
      stage
    ])
    assert.ok(existsSync(join(stage, 'server/halo')))
    assert.equal(existsSync(join(stage, 'server/halo/._probe')), false)
  } finally {
    rmSync(probe, { force: true })
    rmSync(stage, { recursive: true, force: true })
  }
})
