/**
 * Compact at: when a run ends with the context this full, compact it.
 */

/** Percent of the context window that starts a compaction. */
export const COMPACT_AT = 13

/**
 * @param {{ percent: number | null } | undefined} usage
 * @param {number} [at]
 */
export const should_compact = (usage, at = COMPACT_AT) => usage?.percent != null && usage.percent >= at

/** @param {any} pi */
export default function (pi) {
  let compacting = false

  pi.on('agent_end', (_event, ctx) => {
    if (compacting || !should_compact(ctx.getContextUsage())) return
    compacting = true
    const done = () => {
      compacting = false
    }
    ctx.compact({ onComplete: done, onError: done })
  })
}
