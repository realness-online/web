import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { shallowMount, flushPromises } from '@vue/test-utils'
import AsAvatar from '@/components/posters/as-avatar.vue'

const { mock_base_image } = vi.hoisted(() => ({ mock_base_image: vi.fn() }))

vi.mock('@/use/base-poster', () => ({ base_image: mock_base_image }))

const itemid = '/+14151234356/posters/1000'

const mount = () =>
  shallowMount(AsAvatar, {
    props: { itemid, label: 'Scott' },
    global: {
      stubs: {
        'as-avatar-live': {
          name: 'AsAvatarLive',
          props: ['itemid'],
          template: '<svg class="live" />'
        }
      }
    }
  })

describe('@/components/posters/as-avatar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('shows the base poster as a still image', async () => {
    mock_base_image.mockResolvedValue('data:image/svg+xml,base')
    const wrapper = mount()
    await flushPromises()
    expect(mock_base_image).toHaveBeenCalledWith(itemid)
    expect(wrapper.find('image').attributes('href')).toBe(
      'data:image/svg+xml,base'
    )
    expect(wrapper.find('svg').attributes('aria-label')).toBe('Scott')
    expect(wrapper.findComponent({ name: 'AsAvatarLive' }).exists()).toBe(false)
  })

  it('draws the old way when the poster has no base', async () => {
    mock_base_image.mockRejectedValue(new Error('no poster'))
    const wrapper = mount()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'AsAvatarLive' }).exists()).toBe(true)
    expect(wrapper.find('image').exists()).toBe(false)
  })

  it('forwards a click', async () => {
    mock_base_image.mockResolvedValue('data:image/svg+xml,base')
    const wrapper = mount()
    await flushPromises()
    await wrapper.find('svg').trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })
})
