import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import AsConversation from '@/components/chat/as-conversation.vue'

vi.mock('@/utils/chat-parts', () => ({ create_parts: () => () => {} }))

const turns = count =>
  Array.from({ length: count }, (_, index) => ({
    sender: index % 2 ? 'Realness' : 'You',
    text: `turn ${index}`
  }))

const fake_chat = messages => ({
  messages: ref(messages),
  draft: ref(''),
  status: ref(''),
  working: ref(false),
  send: vi.fn()
})

const mount_with = async messages => {
  const wrapper = mount(AsConversation, {
    props: { chat: fake_chat(messages) }
  })
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('a long conversation', () => {
  it('c1: draws only the newest turns of a thousand', async () => {
    const wrapper = await mount_with(turns(1000))
    await wrapper.vm.to_end()
    const drawn = wrapper.findAll('ol[data-chat] > li')
    expect(drawn.length).toBeLessThan(50)
    expect(drawn.at(-1).text()).toContain('turn 999')
    wrapper.unmount()
  })

  it('c1: draws the first turns, and only those, when the reader scrolls to the top', async () => {
    const wrapper = await mount_with(turns(1000))
    await wrapper.vm.to_end()
    const list = wrapper.get('ol[data-chat]').element
    for (const [name, value] of Object.entries({
      clientHeight: 500,
      scrollTop: 0
    }))
      Object.defineProperty(list, name, { value, configurable: true })
    await wrapper.get('ol[data-chat]').trigger('scroll')
    await vi.waitFor(() =>
      expect(wrapper.get('ol[data-chat] > li').text()).toContain('turn 0')
    )
    expect(wrapper.findAll('ol[data-chat] > li').length).toBeLessThan(50)
    wrapper.unmount()
  })
})
