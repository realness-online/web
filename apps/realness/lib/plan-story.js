const PROMOTE = /^## Promote\n([\s\S]*?)(?=^## |(?![\s\S]))/m

/**
 * A plan's `## Promote` section, its story, or null when it has none.
 * @param {string} text
 * @returns {string | null}
 */
export const story_of = text => text.match(PROMOTE)?.[1]?.trim() || null
