const MOST = 8
const MINE = 'My vault'
const COMMONS = 'Commons'

/**
 * Where a plan lives: the person's vault, the org that shares it, or the commons.
 * @param {{ source?: string, area: string }} plan
 */
const place_of = plan => {
  if (plan.source === 'org') return plan.area
  if (plan.source === 'commons') return COMMONS
  return MINE
}

/**
 * A plan stands in a filter by its place or its topic.
 * @param {{ source?: string, area: string, topic?: string }} plan
 * @param {string} name
 */
export const in_filter = (plan, name) =>
  !name || place_of(plan) === name || plan.topic === name

/**
 * @param {string[]} names
 * @returns {Map<string, number>}
 */
const counted = names => {
  const counts = new Map()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return counts
}

/**
 * The filters for a list of plans: places first (mine, each org, the commons),
 * then topics by size. A filter holding one plan only is left out; at most 8.
 * @param {{ source?: string, area: string, topic?: string }[]} plans
 * @returns {string[]}
 */
export const plan_filters = plans => {
  const places = counted(plans.map(place_of))
  const orgs = [...places.keys()]
    .filter(name => name !== MINE && name !== COMMONS)
    .sort()
  const by_place = [MINE, ...orgs, COMMONS].filter(
    name => (places.get(name) ?? 0) > 1
  )
  const topics = [
    ...counted(plans.map(plan => plan.topic ?? '').filter(Boolean))
  ]
    .filter(([name, count]) => count > 1 && !places.has(name))
    .sort(([a, size_a], [b, size_b]) => size_b - size_a || a.localeCompare(b))
    .map(([name]) => name)
  return [...by_place, ...topics].slice(0, MOST)
}
