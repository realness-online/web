/** Names that differ only by case cannot both live on a case-folding disk. */
const case_key = name => name.normalize('NFC').toLowerCase()

/**
 * In each case-collision group, keep one name and hold the rest.
 * @param {Iterable<string>} names
 * @param {Set<string>} present names already on the local disk
 * @returns {Set<string>}
 */
export const case_collisions = (names, present = new Set()) => {
  const groups = new Map()
  for (const name of names) {
    const key = case_key(name)
    const group = groups.get(key) ?? []
    group.push(name)
    groups.set(key, group)
  }
  const held = new Set()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const chosen = group.find(name => present.has(name)) ?? [...group].sort()[0]
    for (const name of group) if (name !== chosen) held.add(name)
  }
  return held
}
