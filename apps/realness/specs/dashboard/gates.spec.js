import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  approve_gate,
  pending_gates,
  undo_gate
} from '../../src/dashboard/gates.js'

const root = mkdtempSync(join(tmpdir(), 'gates-'))
after(() => rmSync(root, { recursive: true, force: true }))

const plan = `---
description: Test plan.
---
# Test Plan

\`\`\`mermaid
flowchart LR
  a1["a1 done"] --> G2{{"G2 Scott decides"}}
  G2 --> a2["a2 next"]
  classDef gate fill:#7e531c;
  class G2 gate;
  class a1 done;
\`\`\`

## Nodes

| id | track | goal | effort | done when |
| --- | --- | --- | --- | --- |
| a1 | T | Done already | cheap | Done |
| G2 | T | Scott decides | gate | Scott tries the page |
| a2 | T | Next | cheap | Spec passes |

### Decisions

- 2026-12-01: A first decision.
`

it('lists pending gates and approves one into the plan, and undo reverses it', () => {
  const folder = join(root, 'vault/Projects/test-plan')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'index.md')
  writeFileSync(file, plan)
  const before = readFileSync(file, 'utf8')
  const gates = pending_gates(root)
  assert.equal(gates.length, 1)
  assert.equal(gates[0].id, 'G2')
  assert.equal(gates[0].plan, 'Test Plan')
  assert.equal(gates[0].done_when, 'Scott tries the page')
  approve_gate(root, 'vault/Projects/test-plan/index.md', 'G2')
  const approved = readFileSync(file, 'utf8')
  assert.match(approved, /\| ~~G2~~ ✓ \|/)
  assert.match(
    approved,
    /^- \d{4}-\d{2}-\d{2}, G2: Gate approved on the dashboard\.$/m
  )
  assert.match(approved, /class .*\bG2\b.* done;/)
  assert.equal(pending_gates(root).length, 0)
  undo_gate(root, 'vault/Projects/test-plan/index.md', 'G2')
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(pending_gates(root).length, 1)
})

it('approves a gate by the absolute path the dashboard sends', () => {
  const gate = pending_gates(root)[0]
  approve_gate(root, gate.file, gate.id)
  assert.equal(pending_gates(root).length, 0)
  undo_gate(root, gate.file, gate.id)
  assert.equal(pending_gates(root).length, 1)
})

it('lists a gate only after its work is done, and refuses to approve it early', () => {
  const folder = join(root, 'vault/Projects/wait-plan')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'index.md')
  const waiting = plan
    .replace('class a1 done;', '')
    .replace(
      '| a1 | T | Done already | cheap | Done |',
      '| a1 | T | Still open | cheap | Not done |'
    )
  writeFileSync(file, waiting)
  assert.equal(
    pending_gates(root).some(gate => gate.file.includes('wait-plan')),
    false
  )
  assert.throws(
    () => approve_gate(root, 'vault/Projects/wait-plan/index.md', 'G2'),
    error => error.status === 409 && /waits on a1/.test(error.message)
  )
  writeFileSync(file, plan)
  assert.equal(
    pending_gates(root).some(gate => gate.file.includes('wait-plan')),
    true
  )
})

it('keeps archived plans and archived files off the gate card', () => {
  const old = join(root, 'vault/Archive/Projects/old-plan.md')
  mkdirSync(join(root, 'vault/Archive/Projects'), { recursive: true })
  writeFileSync(old, plan)
  const hidden = join(root, 'vault/Projects/hidden-plan')
  mkdirSync(hidden, { recursive: true })
  writeFileSync(
    join(hidden, 'index.md'),
    plan.replace(
      'description: Test plan.',
      'description: Test plan.\narchived: 2026-12-01'
    )
  )
  assert.deepEqual(
    pending_gates(root).filter(
      gate =>
        gate.file.includes('old-plan') || gate.file.includes('hidden-plan')
    ),
    []
  )
})
