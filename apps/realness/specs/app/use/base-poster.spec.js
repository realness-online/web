import { describe, it, expect, vi } from 'vite-plus/test'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { use_base_poster } from '@/use/base-poster'

const { stored } = vi.hoisted(() => ({ stored: vi.fn() }))

vi.mock('@/utils/export-poster', () => ({ stored_poster_base: stored }))

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg"><g itemprop="shadows"></g><g itemprop="layers"><g itemprop="sand"></g></g></svg>'

const drawn = itemid => {
  /** @type {ReturnType<typeof use_base_poster> | null} */
  let result = null
  mount(
    defineComponent({
      setup() {
        result = use_base_poster(() => itemid)
        return () => h('div')
      }
    })
  )
  return () => result
}

describe('use_base_poster', () => {
  it('draws every poster from its base, on any page', async () => {
    stored.mockResolvedValue(SVG)
    const read = drawn('/+1/posters/1')
    await flushPromises()
    await nextTick()
    expect(read().base.value?.layers).toEqual(['sand'])
    expect(read().failed.value).toBe(false)
  })

  it('draws the old way when the stored files make no base', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stored.mockRejectedValue(new Error('no poster item'))
    const read = drawn('/+1/posters/2')
    await flushPromises()
    expect(read().base.value).toBe(null)
    expect(read().failed.value).toBe(true)
  })
})
