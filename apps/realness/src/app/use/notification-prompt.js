import { notifications_prompted, visits } from '@/utils/preference'

/** The visit the notification prompt may first appear on; earlier ones stay quiet. */
export const PROMPT_VISIT = 3

/** Count this visit and return the running total. */
export const count_visit = () => {
  visits.value += 1
  return visits.value
}

/** Whether this visit may show the prompt: never asked before, and late enough. */
export const should_prompt = () =>
  !notifications_prompted.value && visits.value >= PROMPT_VISIT
