import { shallowMount } from '@vue/test-utils'
import { vi } from 'vite-plus/test'
import { nextTick } from 'vue'
import as_path from '@/components/posters/as-path'

const mock_path_element = {
  getAttribute: vi.fn().mockReturnValue('M0,0 L100,100'),
  setAttribute: vi.fn(),
  style: {}
}

vi.mock('@/use/path', () => ({
  is_path: vi.fn().mockReturnValue(true)
}))

vi.mock('@/use/poster', () => ({
  is_vector_id: vi.fn().mockReturnValue(true),
  is_svg_valid: vi.fn().mockReturnValue(true)
}))

vi.mock('@/utils/preference', () => ({
  stroke: { value: '#000000' },
  shadow: { value: '#ffffff' }
}))

describe('@/components/posters/as-path.vue', () => {
  describe('Renders', () => {
    it('a path from one provided', () => {
      const wrapper = shallowMount(as_path, {
        props: {
          itemprop: 'regular',
          path: mock_path_element,
          fill: '#ffffff',
          stroke: '#000000',
          id: 'test-path'
        }
      })
      expect(wrapper.element).toMatchSnapshot()
    })

    it('without measuring the path length', async () => {
      const wrapper = shallowMount(as_path, {
        props: {
          itemprop: 'regular',
          path: mock_path_element,
          fill: '#ffffff',
          stroke: '#000000',
          id: 'test-path'
        }
      })
      const measure = vi.fn(() => 0)
      wrapper.element.getTotalLength = measure
      await nextTick()
      await nextTick()
      expect(measure).not.toHaveBeenCalled()
    })
  })
})
