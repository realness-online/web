/**
 * Run every job, at most `limit` at a time; each starts as one ends.
 * @template T, R
 * @param {T[]} jobs
 * @param {number} limit
 * @param {(job: T) => Promise<R>} work
 * @returns {Promise<R[]>}
 */
export const at_most = async (jobs, limit, work) => {
  const results = []
  let next = 0
  const lane = async () => {
    if (next >= jobs.length) return
    const at = next
    next += 1
    results[at] = await work(jobs[at])
    await lane()
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane))
  return results
}
