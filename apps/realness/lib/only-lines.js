/**
 * The lines each text has that the other does not, counting repeats, with
 * markup stripped so a page reads as its words.
 * @param {string} mine
 * @param {string} theirs
 * @returns {{ mine: string[], theirs: string[] }}
 */
export const only_lines = (mine, theirs) => {
  const lines = text =>
    text
      .split('\n')
      .map(line =>
        line
          .replaceAll(/<[^>]*>/g, ' ')
          .replaceAll(/\s+/g, ' ')
          .trim()
      )
      .filter(Boolean)
  const minus = (a, b) => {
    /** @type {Map<string, number>} */
    const left = new Map()
    for (const line of b) left.set(line, (left.get(line) ?? 0) + 1)
    return a.filter(line => {
      const count = left.get(line) ?? 0
      if (!count) return true
      left.set(line, count - 1)
      return false
    })
  }
  const a = lines(mine)
  const b = lines(theirs)
  return { mine: minus(a, b), theirs: minus(b, a) }
}
