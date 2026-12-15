import { story_of } from '#root/lib/plan-story.js'

/**
 * The plan's title and its `## Promote` section, or null when it has none.
 * @param {string} text
 * @returns {string | null}
 */
export const plan_story = text => {
  const story = story_of(text)
  if (!story) return null
  const title = text.match(/^# .+$/m)?.[0] ?? ''
  return `${title}\n\n${story}\n`
}

/**
 * A plan opens on its story when the index chose Story.
 * @param {unknown} view
 */
export const opens_on_story = view => view === 'story'
