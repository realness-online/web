import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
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
