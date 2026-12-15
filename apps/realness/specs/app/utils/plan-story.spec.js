import { describe, expect, it } from 'vite-plus/test'
import { opens_on_story, plan_story } from '@/utils/plan-story'

const plan = `# One Network

## Summary

Work words.

## Promote

**One line:** Teams share plans.

## Nodes

| ~~o1~~ ✓ |
`

describe('plan_story', () => {
  it('keeps the title and the Promote section only', () => {
    expect(plan_story(plan)).toBe(
      '# One Network\n\n**One line:** Teams share plans.\n'
    )
  })

  it('reads a Promote section at the end of the plan', () => {
    expect(plan_story('# P\n\n## Promote\n\nLast.\n')).toBe('# P\n\nLast.\n')
  })

  it('is null for a plan with no story', () => {
    expect(plan_story('# P\n\n## Nodes\n')).toBeNull()
    expect(plan_story('# P\n\n## Promote\n\n## Nodes\n')).toBeNull()
  })
})

describe('opens_on_story', () => {
  it('opens on the story only when the index chose it', () => {
    expect(opens_on_story('story')).toBe(true)
    expect(opens_on_story('work')).toBe(false)
    expect(opens_on_story(undefined)).toBe(false)
  })
})
