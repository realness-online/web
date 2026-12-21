/**
 * v1: a plan note becomes one row of the planning index.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { area_of, plan_summary } from '#root/src/sync/vault-plans.js'

const note = (itemid, body) =>
  `---\nitemid: "${itemid}"\ncreated: 2026-11-13T14:19:24-08:00\n---\n\n${body}`

const PLAN = note(
  '/+1555/projects/1',
  `# Hosting

\`\`\`mermaid
flowchart LR
  h1["h1 one"] --> h2["h2 two"]
  class h1 active;
  class h2 blocked;
\`\`\`

## Nodes

| Node | Goal | Effort |
| ---- | ---- | ------ |
| h1   | One  | cheap  |
| ~~h2~~ ✓ | Two | cheap |

## Notes

Text.
`
)

it('reads a plan: title, area, diagram, and node states', () => {
  assert.deepEqual(plan_summary('Projects/realness-hosting.md', PLAN), {
    itemid: '/+1555/projects/1',
    path: 'Projects/realness-hosting.md',
    title: 'Hosting',
    area: 'Realness',
    topic: '',
    ongoing: false,
    scout: false,
    archived: false,
    actor: '',
    created: '2026-11-13T14:19:24-08:00',
    diagram:
      'flowchart LR\n  h1["h1 one"] --> h2["h2 two"]\n  class h1 active;\n  class h2 blocked;\n',
    story: '',
    nodes: { open: 1, done: 1, active: ['h1'], blocked: ['h2'] }
  })
})

it('reads the story a plan writes in its Promote section', () => {
  const plan = plan_summary(
    'Projects/a.md',
    note('/+1555/projects/2', '# A\n\n## Promote\n\nWins so far.\n\n## Nodes\n')
  )
  assert.equal(plan?.story, 'Wins so far.')
})

it('names a folder plan by its folder and skips notes that are not plans', () => {
  const folder = plan_summary('Projects/realness-leads/index.md', PLAN)
  assert.equal(folder?.area, 'Realness')
  assert.equal(folder?.scout, false)
  assert.equal(
    plan_summary('Projects/realness-leads/index.md', PLAN, true)?.scout,
    true
  )
  assert.equal(plan_summary('Projects/notes.md', '# Not a plan\n'), null)
  assert.equal(plan_summary('Areas/Blog/post.md', PLAN), null)
  const inner = plan_summary('Projects/deep/inner/index.md', PLAN)
  assert.equal(inner?.title, 'Hosting')
  assert.equal(inner?.path, 'Projects/deep/inner/index.md')
  assert.equal(inner?.area, 'Deep')
})

it('reads an archived plan and marks it archived', () => {
  const plan = plan_summary('Archive/Projects/music-mpc.md', PLAN)
  assert.equal(plan?.archived, true)
  assert.equal(plan?.area, 'Music')
  assert.equal(plan_summary('Archive/Areas/music-mpc.md', PLAN), null)
})

it('marks a plan archived from its front matter', () => {
  const marked = PLAN.replace('---\n\n', 'archived: true\n---\n\n')
  assert.equal(plan_summary('Projects/music-mpc.md', marked)?.archived, true)
})

it('names an area from its prefix, and keeps an unknown one readable', () => {
  assert.equal(area_of('Projects/realness-hosting.md'), 'Realness')
  assert.equal(area_of('Projects/site.md'), 'Site')
})

it('c1: names the actor a plan runs on, from its front matter', () => {
  const on_actor = PLAN.replace('---\n\n', 'actor: a-12ab\n---\n\n')
  assert.equal(
    plan_summary('Projects/realness-hosting.md', on_actor).actor,
    'a-12ab'
  )
})

it('reads the ongoing label from a plan front matter', () => {
  const marked = PLAN.replace('---\n\n', 'ongoing: true\n---\n\n')
  assert.equal(
    plan_summary('Projects/realness-harness/index.md', marked)?.ongoing,
    true
  )
})

it('f1: reads the topic a plan names beside its itemid', () => {
  const marked = PLAN.replace('---\n\n', 'topic: chat\n---\n\n')
  assert.equal(plan_summary('Projects/realness-chat.md', marked)?.topic, 'chat')
})
