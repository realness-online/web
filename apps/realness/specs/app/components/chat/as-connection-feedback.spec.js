import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import AsConnectionFeedback from '@/components/chat/as-connection-feedback.vue'

const progress = {
  stage: 'restoring_files',
  state: 'starting',
  elapsed_ms: 8400
}

describe('@/components/chat/as-connection-feedback', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('names the stage in plain words and counts every second', async () => {
    const feedback = mount(AsConnectionFeedback, { props: { progress } })
    expect(feedback.get('[role="status"]').text()).toBe(
      'Bringing back your files'
    )
    expect(feedback.get('time').text()).toBe('8 s')
    expect(feedback.get('time').attributes('datetime')).toBe('PT8S')
    expect(feedback.attributes('aria-busy')).toBe('true')
    expect(feedback.find('button').exists()).toBe(false)
    vi.advanceTimersByTime(3000)
    await feedback.vm.$nextTick()
    expect(feedback.get('time').text()).toBe('11 s')
    await feedback.setProps({
      progress: {
        stage: 'starting_halo',
        state: 'complete',
        elapsed_ms: 15000
      }
    })
    expect(feedback.get('[role="status"]').text()).toBe('Waking up')
    expect(feedback.get('time').text()).toBe('15 s')
    expect(feedback.text()).not.toContain('reported')
    feedback.unmount()
  })

  it('never invents stages from waiting time, but the clock still moves', async () => {
    const feedback = mount(AsConnectionFeedback, {
      props: { progress: { stage: 'unknown' } }
    })
    vi.advanceTimersByTime(40_000)
    await feedback.vm.$nextTick()
    expect(feedback.get('[role="status"]').text()).toBe('Connecting...')
    expect(feedback.text()).not.toContain('Waking up')
    expect(feedback.get('time').text()).toBe('40 s')
    await feedback.setProps({
      progress: { stage: ['starting_halo'], elapsed_ms: 40000 }
    })
    expect(feedback.get('[role="status"]').text()).toBe('Connecting...')
    feedback.unmount()
  })

  it('keeps warning feedback and centered Retry beneath the clock', async () => {
    const feedback = mount(AsConnectionFeedback, {
      props: { progress, problem: 'Actor startup failed' }
    })
    expect(feedback.get('[role="alert"]').text()).toBe('Actor startup failed')
    expect(feedback.element.children[0].tagName).toBe('P')
    expect(feedback.element.children[1].tagName).toBe('TIME')
    expect(feedback.element.children[2].tagName).toBe('BUTTON')
    expect(feedback.attributes('aria-busy')).toBeUndefined()
    vi.advanceTimersByTime(5000)
    await feedback.vm.$nextTick()
    expect(feedback.get('time').text()).toBe('8 s')
    await feedback.get('button').trigger('click')
    expect(feedback.emitted('retry')).toHaveLength(1)
    feedback.unmount()
  })

  it('reports nonfatal stage failure without claiming the operation stopped', () => {
    const feedback = mount(AsConnectionFeedback, {
      props: { progress: { ...progress, state: 'failed' } }
    })
    expect(feedback.get('[role="alert"]').text()).toBe(
      'Bringing back your files failed'
    )
    expect(feedback.attributes('aria-busy')).toBe('true')
    expect(feedback.find('button').exists()).toBe(false)
    feedback.unmount()
  })

  it('shows no clock when a problem has nothing measured', () => {
    const feedback = mount(AsConnectionFeedback, {
      props: {
        progress: null,
        problem: 'Realness is starting on this computer'
      }
    })
    expect(feedback.find('time').exists()).toBe(false)
    expect(feedback.find('button').exists()).toBe(true)
    feedback.unmount()
  })

  it('keeps counting across a new trace and names the starting phase', async () => {
    const feedback = mount(AsConnectionFeedback, { props: { progress } })
    expect(feedback.get('section').attributes('data-phase')).toBe('connecting')
    vi.advanceTimersByTime(2000)
    await feedback.vm.$nextTick()
    expect(feedback.get('time').text()).toBe('10 s')
    await feedback.setProps({
      progress: {
        stage: 'connecting_terminal',
        state: 'starting',
        elapsed_ms: 0,
        source: 'terminal'
      }
    })
    expect(feedback.get('[role="status"]').text()).toBe('Starting')
    expect(feedback.get('section').attributes('data-phase')).toBe('starting')
    expect(feedback.get('time').text()).toBe('8 s')
    feedback.unmount()
  })

  it('lists finished stages with their times above the current line', () => {
    const feedback = mount(AsConnectionFeedback, {
      props: {
        progress: {
          stage: 'connecting_terminal',
          state: 'starting',
          elapsed_ms: 0,
          source: 'terminal'
        },
        stages: [
          { stage: 'starting_halo', ms: 2400 },
          { stage: 'restoring_files', ms: 1700 }
        ]
      }
    })
    const lines = feedback.findAll('li')
    expect(lines.map(line => line.get('span').text())).toEqual([
      'Waking up',
      'Bringing back your files'
    ])
    expect(lines.map(line => line.get('time').text())).toEqual(['2 s', '1 s'])
    expect(feedback.get('[role="status"]').text()).toBe('Starting')
    feedback.unmount()
  })

  it('treats invalid measurements as zero', () => {
    for (const elapsed_ms of [undefined, NaN, -1, '8400']) {
      const feedback = mount(AsConnectionFeedback, {
        props: { progress: { ...progress, elapsed_ms } }
      })
      expect(feedback.get('time').text()).toBe('0 s')
      feedback.unmount()
    }
  })
})
