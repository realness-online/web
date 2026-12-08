import { describe, it, expect, beforeEach } from 'vite-plus/test'
import {
  PROMPT_VISIT,
  count_visit,
  should_prompt
} from '@/use/notification-prompt'
import { notifications_prompted, visits } from '@/utils/preference'

describe('@/use/notification-prompt', () => {
  beforeEach(() => {
    visits.value = 0
    notifications_prompted.value = false
  })

  it('asks on the third visit', () => {
    expect(count_visit()).toBe(1)
    expect(should_prompt()).toBe(false)
    expect(count_visit()).toBe(2)
    expect(should_prompt()).toBe(false)
    expect(count_visit()).toBe(PROMPT_VISIT)
    expect(should_prompt()).toBe(true)
  })

  it('asks once, never after the person was prompted', () => {
    for (let visit = 0; visit < PROMPT_VISIT; visit++) count_visit()
    expect(should_prompt()).toBe(true)
    notifications_prompted.value = true
    expect(should_prompt()).toBe(false)
  })
})
