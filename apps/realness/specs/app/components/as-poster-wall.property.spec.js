import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import * as fc from 'fast-check'
import AsPosterWall from '@/components/as-poster-wall.vue'

vi.mock('@/utils/thoughts', () => ({
  thoughts_for_author: items =>
    items.map(item => ({ posters: [item], statements: [] }))
}))

const author = '/+14151234356'
const poster = n => ({ id: `${author}/posters/${1_700_000_000_000 + n}` })
const count = 6

const drag = fc
  .record({
    from: fc.nat(count - 1),
    to: fc.nat(count - 1),
    end: fc.constantFrom('drop', 'dragend')
  })
  .filter(step => step.from !== step.to)

describe('poster wall, random drags', () => {
  it('keeps every poster exactly once', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(drag, { maxLength: 20 }), async steps => {
        const posters = Array.from({ length: count }, (_, n) => poster(n))
        const wall = mount(AsPosterWall, {
          props: { posters },
          slots: {
            default:
              '<template #default="{ poster }"><i>{{ poster.id }}</i></template>'
          }
        })
        const at = n => wall.find(`[data-poster="${poster(n).id}"]`)
        for (const { from, to, end } of steps) {
          await at(from).trigger('dragstart')
          await at(to).trigger('dragover')
          await at(from).trigger(end)
        }
        const ids = wall.vm.layout.places.map(place => place.poster.id)
        expect([...ids].sort()).toEqual(posters.map(p => p.id).sort())
        wall.unmount()
      }),
      { numRuns: 100 }
    )
  })
})
