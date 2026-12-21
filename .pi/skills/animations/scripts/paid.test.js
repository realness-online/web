import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))

for (const script of ['street-paint.js', 'shadow-boxes.js'])
  test(`${script} stops without PAID=yes`, () => {
    const env = { ...process.env, PAID: '', OPENROUTER_API_KEY: 'none' }
    const run = spawnSync('node', [here + script], { env, encoding: 'utf8' })
    assert.equal(run.status, 4)
    assert.match(run.stderr, /PAID=yes/)
  })
