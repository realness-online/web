import { it } from 'node:test'
import assert from 'node:assert/strict'
import { plan_of } from '../../src/dashboard/plans.js'

const plan = ({
  gate = 'gate',
  rows = [
    '| ~~a~~ ✓ | T | Done | cheap | Done |',
    '| G | T | Scott decides | gate | Scott tries it |',
    '| b | T | After gate | cheap | Spec passes |'
  ],
  classes = '  class a done;\n  class G gate;'
} = {}) => `---
description: Test plan.
itemid: "/+15555550120/projects/1"
---
# Test Plan

\`\`\`mermaid
flowchart LR
  a["a"] --> ${gate}{{"G Scott decides"}}
  G --> b["b"]
  classDef gate fill:#7e531c;
${classes}
\`\`\`

## Nodes

| id | track | goal | effort | done when |
| --- | --- | --- | --- | --- |
${rows.join('\n')}
`

const entry = text => ({
  path: 'Projects/test-plan/index.md',
  text,
  changed: '2026-12-21T00:00:00.000Z'
})

it('ignores fixture plans inside a nested vault copy', () => {
  assert.equal(
    plan_of({
      ...entry(plan()),
      path: 'Projects/harness-optimization/tasks/fresh/plan-next/folder/vault/Projects/garden/index.md'
    }),
    null
  )
})

it('does not pick work after a pending gate as the next step', () => {
  const data = plan_of(entry(plan()))
  assert.equal(data.next.id, 'G')
})

it('picks the gate only after its work before is done', () => {
  const waiting = plan({
    rows: [
      '| a | T | Still open | cheap | Not done |',
      '| G | T | Scott decides | gate | Scott tries it |',
      '| b | T | After gate | cheap | Spec passes |'
    ],
    classes: '  class G gate;'
  })
  assert.equal(plan_of(entry(waiting)).next.id, 'a')
})

it('picks work after a gate once the gate is done', () => {
  const passed = plan({
    rows: [
      '| ~~a~~ ✓ | T | Done | cheap | Done |',
      '| ~~G~~ ✓ | T | Scott decides | gate | Scott tries it |',
      '| b | T | After gate | cheap | Spec passes |'
    ],
    classes: '  class a done;\n  class G gate;\n  class G done;'
  })
  assert.equal(plan_of(entry(passed)).next.id, 'b')
})

it('reads every node table and the active class', () => {
  const text = `${plan({ classes: '  class a done;\n  class G gate;\n  class c active;' })}
### Later

| Id | Goal | Effort | Done when |
| --- | --- | --- | --- |
| c | Second table | cheap | Spec passes |
`
  const data = plan_of(entry(text))
  assert.equal(data.next.id, 'c')
})
