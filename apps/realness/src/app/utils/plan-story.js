const PROMOTE = /^## Promote\n([\s\S]*?)(?=^## |(?![\s\S]))/m

/**
 * The plan's title and its `## Promote` section, or null when it has none.
 * @param {string} text
 * @returns {string | null}
 */
export const plan_story = text => {
  const story = text.match(PROMOTE)?.[1]?.trim()
  if (!story) return null
  const title = text.match(/^# .+$/m)?.[0] ?? ''
  return `${title}\n\n${story}\n`
}

/**
 * A finished plan opens on its story; `?view=` picks either view.
 * @param {string} path
 * @param {unknown} view
 */
export const opens_on_story = (path, view) =>
  view === 'story' || (view !== 'work' && /(^|\/)Archive\//.test(path))
