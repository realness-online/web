/**
 * The root plan of the project folder a plan sits in, or '' when the plan is
 * a root or its root is not listed.
 * @param {string} path
 * @param {Set<string>} paths
 */
const root_of = (path, paths) => {
  const match = /^(.*?)(Archive\/)?Projects\/([^/]+)\//.exec(path)
  if (!match) return ''
  const root = `${match[1]}${match[2] ?? ''}Projects/${match[3]}/index.md`
  return root !== path && paths.has(root) ? root : ''
}

/**
 * Plans inside a project folder stay on the project's root plan.
 * @template T
 * @param {T[]} plans in display order
 * @param {(plan: T) => string} path_of
 * @returns {{ plan: T, nested: T[] }[]}
 */
export const plan_groups = (plans, path_of) => {
  const paths = new Set(plans.map(path_of))
  const nested = new Map()
  const roots = []
  for (const plan of plans) {
    const root = root_of(path_of(plan), paths)
    if (!root) roots.push(plan)
    else nested.set(root, [...(nested.get(root) ?? []), plan])
  }
  return roots.map(plan => ({ plan, nested: nested.get(path_of(plan)) ?? [] }))
}
