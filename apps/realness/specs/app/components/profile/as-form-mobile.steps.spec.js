import './as-form-mobile.setup.js'
import { shallowMount, flushPromises } from '@vue/test-utils'
import { vi, describe, it, expect, beforeEach } from 'vite-plus/test'
import as_form from '@/components/profile/as-form-mobile'
import { Recaptcha, sign_in } from '@/utils/serverless-auth'
import { person } from './as-form-mobile.setup.js'

const captcha_options = () => Recaptcha.mock.calls.at(-1)[2]

const mount_ready = async () => {
  const wrapper = await shallowMount(as_form, {
    props: { person },
    global: { stubs: { icon: false } }
  })
  await flushPromises()
  return wrapper
}

describe('as-form-mobile - sign-on steps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.document.querySelector = vi
      .fn()
      .mockReturnValue({ scrollIntoView: vi.fn() })
  })

  it('walks phone, captcha, code, then signed on', async () => {
    const wrapper = await mount_ready()
    expect(wrapper.vm.step).toBe('phone')
    expect(wrapper.find('#mobile').exists()).toBe(true)

    await wrapper.find('#authorize').trigger('click')
    await flushPromises()
    expect(wrapper.vm.step).toBe('captcha')
    expect(wrapper.find('#mobile').exists()).toBe(false)

    await captcha_options().callback()
    await flushPromises()
    expect(wrapper.vm.step).toBe('code')
    expect(wrapper.find('#verification-code').exists()).toBe(true)

    await wrapper.find('#submit-verification').trigger('click')
    await flushPromises()
    expect(wrapper.vm.step).toBe('signed_on')
    expect(wrapper.emitted('signed-on')).toBeTruthy()
    expect(wrapper.emitted('working').at(-1)).toEqual([true])
  })

  it.each(['error-callback', 'expired-callback'])(
    'returns to phone entry on captcha %s',
    async name => {
      const wrapper = await mount_ready()
      await wrapper.find('#authorize').trigger('click')
      await flushPromises()

      captcha_options()[name]()
      await flushPromises()
      expect(wrapper.vm.step).toBe('phone')
      expect(wrapper.find('#authorize').exists()).toBe(true)
      expect(wrapper.find('#integrity-denied').text()).toMatch(/Try again/)
    }
  )

  it('returns to phone entry when the captcha throws', async () => {
    Recaptcha.mockImplementationOnce(function () {
      return { verify: vi.fn(() => Promise.reject(new Error('net'))) }
    })
    const wrapper = await mount_ready()
    await wrapper.find('#authorize').trigger('click')
    await flushPromises()
    expect(wrapper.vm.step).toBe('phone')
  })

  it('returns to phone entry when the text fails to send', async () => {
    sign_in.mockRejectedValueOnce(new Error('quota'))
    const wrapper = await mount_ready()
    await wrapper.find('#authorize').trigger('click')
    await flushPromises()

    await captcha_options().callback()
    await flushPromises()
    expect(wrapper.vm.step).toBe('phone')
    expect(wrapper.find('#integrity-denied').text()).toMatch(/Try again/)
  })

  it('returns to code entry when the code is wrong', async () => {
    const wrapper = await mount_ready()
    wrapper.vm.step = 'code'
    wrapper.vm.authorizer = { confirm: vi.fn(() => Promise.reject()) }
    await wrapper.vm.$nextTick()

    await wrapper.find('#submit-verification').trigger('click')
    await flushPromises()
    expect(wrapper.vm.step).toBe('code')
    expect(wrapper.find('#integrity-denied').text()).toMatch(/incorrect/)
  })
})
