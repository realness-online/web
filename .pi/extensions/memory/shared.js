/**
 * q4: sessions other people shared, as a block under the search results.
 * @param {string[]} sessions
 */
export const format_shared = sessions =>
  sessions.length
    ? `\n\nShared sessions (other people's; read one with realness files cat):\n${sessions.map(path => `- ${path}`).join('\n')}`
    : ''
