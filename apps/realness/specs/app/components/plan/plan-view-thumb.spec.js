import { readFileSync as read_file_sync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const source = read_file_sync(
  join(
    import.meta.dirname,
    '../../../../src/app/components/plan/plan-view.vue'
  ),
  'utf8'
)

describe('the plan view slider', () => {
  it('moves its dot to each view in slider order', () => {
    const order = source.match(/const options = \[([^\]]+)\]/)[1]
    const views = [...order.matchAll(/'(\w+)'/g)].map(match => match[1])
    expect(views).toEqual(['dashboard', 'work', 'story'])
    views.forEach((view, thumb) =>
      expect(source).toContain(
        `&[data-view='${view}'] {\n      --thumb: ${thumb};\n    }`
      )
    )
  })
})
