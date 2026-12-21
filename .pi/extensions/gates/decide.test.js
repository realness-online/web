import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decide_gate, plan_path } from './decide.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const scratch = join(ROOT, 'artifacts/gates-test', String(process.pid))

const plan = first => `# Team Plan

\`\`\`mermaid
flowchart LR
  a1["a1"] --> G2{{"G2 Scott decides"}}
  G2 --> a2["a2"]
  class G2 gate;
  class ${first} done;
\`\`\`

| id | track | goal | effort | done when |
| --- | --- | --- | --- | --- |
| ${first === 'a1' ? '~~a1~~ ✓' : 'a1'} | T | Work | cheap | Done |
| G2 | T | Scott decides | gate | Scott says yes |
| a2 | T | Next | cheap | Spec passes |

### Decisions

- 2026-12-01: A first decision.
`

test('a gate file is a vault plan or an org plan, nothing else', () => {
  assert.equal(plan_path('Projects/a/index.md', '/r'), '/r/vault/Projects/a/index.md')
  assert.equal(plan_path('orgs/+team/Projects/a.md', '/r'), '/r/orgs/+team/Projects/a.md')
  assert.throws(() => plan_path('../etc/passwd', '/r'), /Not a plan file/)
  assert.throws(() => plan_path('orgs/+team/members.html', '/r'), /Not a plan file/)
})

test('approve_gate marks the gate done the dashboard way, and refuses early', async () => {
  const file = 'orgs/+team/Projects/plan.md'
  const path = join(scratch, file)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, plan('x0'))
  await assert.rejects(decide_gate({ file, id: 'G2' }, scratch), /waits on a1/)

  await writeFile(path, plan('a1'))
  assert.match(await decide_gate({ file, id: 'G2' }, scratch), /approved/)
  const saved = await readFile(path, 'utf8')
  assert.match(saved, /\| ~~G2~~ ✓ \|/)
  assert.match(saved, /class a1,G2 done;/)
  assert.match(saved, /G2: Gate approved on the dashboard/)

  await decide_gate({ file, id: 'G2', undo: true }, scratch)
  assert.doesNotMatch(await readFile(path, 'utf8'), /~~G2~~/)
  await rm(scratch, { recursive: true, force: true })
})
