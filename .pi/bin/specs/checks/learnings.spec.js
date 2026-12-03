import { it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fault_of, learnings_of, main, report_of } from '../../checks/learnings.js'

it('reads only the bullets under the Learnings heading', () => {
  const source = [
    '## Working preferences',
    '- a preference',
    '## Learnings',
    '- When a build ships, grade the shipped artifact.',
    'Prose between bullets stays prose.',
    '- When a deploy runs long, detach it.',
    '## After'
  ].join('\n')
  assert.deepEqual(
    learnings_of(source).map(({ text }) => text),
    ['When a build ships, grade the shipped artifact.', 'When a deploy runs long, detach it.']
  )
})

it('accepts an action that names when to recall it', () => {
  assert.equal(fault_of('When a build ships, grade the shipped artifact.'), null)
  assert.equal(fault_of('Restarting a host: check its live sessions first.'), null)
})

it('rejects a line with no situation', () => {
  assert.match(fault_of('Short replies; no side investigations.'), /no situation/)
  assert.match(fault_of('Sites link the realness palette.'), /no situation/)
})

it('rejects a hedge and a dangling subject', () => {
  assert.match(fault_of('When editing, be careful with config.'), /hedges/)
  assert.match(fault_of('This matters when the build runs.'), /opens with this/)
})

it('rejects a line too long to read', () => {
  const long = `When packing, ${new Array(46).fill('word').join(' ')}`
  assert.match(fault_of(long), /keep under 45/)
})

it('reports the file as one line, and fails with the reason', () => {
  const folder = mkdtempSync(join(tmpdir(), 'learnings-'))
  const good = join(folder, 'good.md')
  writeFileSync(good, '## Learnings\n\n- When a build ships, grade it.\n')
  assert.deepEqual(report_of('## Learnings\n- When a build ships, grade it.'), {
    count: 1,
    faults: []
  })
  assert.equal(main(good), 0)

  const bad = join(folder, 'bad.md')
  writeFileSync(bad, '## Learnings\n\n- Short replies.\n')
  const failed = main(bad)
  assert.equal(failed, 1)
  assert.equal(report_of('## Learnings\n- Short replies.').faults.length, 1)
})
