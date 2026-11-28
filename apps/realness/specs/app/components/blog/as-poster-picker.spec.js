import { flushPromises as flush_promises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import {
  afterEach as after_each,
  beforeEach as before_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import AsPosterPicker from '@/components/blog/as-poster-picker.vue'

const posters = ref([])
const for_person = vi.fn(async () => {})
const poster_choices = vi.fn(async () => [])

vi.mock('@/use/poster', () => ({
  use_posters: () => ({ for_person, posters })
}))
vi.mock('@/blog/poster-choices', () => ({
  poster_choices: (...args) => poster_choices(...args)
}))
vi.mock('@/components/blog/as-poster-choice.vue', () => ({
  default: { props: ['svg'], template: '<svg />' }
}))

const open = async () => {
  const picker = mount(AsPosterPicker)
  await flush_promises()
  return picker
}

describe('as-poster-picker', () => {
  before_each(() => {
    localStorage.me = '/+1'
    posters.value = []
    poster_choices.mockResolvedValue([])
  })
  after_each(() => {
    delete localStorage.me
    vi.clearAllMocks()
  })

  it('says so when no one is signed in', async () => {
    delete localStorage.me
    const picker = await open()
    expect(for_person).not.toHaveBeenCalled()
    expect(picker.get('[role="status"]').text()).toBe('No posters yet')
  })

  it('says so when the person has no posters', async () => {
    const picker = await open()
    expect(for_person).toHaveBeenCalledWith({ id: '/+1' })
    expect(picker.get('[role="status"]').text()).toBe('No posters yet')
  })

  it('says so when posters exist but none load', async () => {
    posters.value = [{ id: '/+1/posters/1' }]
    const picker = await open()
    expect(picker.get('[role="status"]').text()).toBe('Posters could not load')
  })

  it('lists each poster and emits the one picked', async () => {
    posters.value = [{ id: '/+1/posters/1' }]
    poster_choices.mockResolvedValue([{ id: '/+1/posters/1', svg: '<svg/>' }])
    const picker = await open()
    await picker.get('li button').trigger('click')
    expect(picker.emitted('pick')).toEqual([['/+1/posters/1']])
  })

  it('emits close', async () => {
    const picker = await open()
    await picker.get('header button').trigger('click')
    expect(picker.emitted('close')).toHaveLength(1)
  })
})
