/**
 * Compact at: when a run ends with the context this full, compact it. The mark
 * is a token count, so a small window is not compacted early; a small window
 * compacts at a share of itself instead.
 */

/** Tokens that start a compaction: 13 percent of a 1 million token window. */
export const COMPACT_TOKENS = 130_000
/** On a smaller window, the share of the window that starts a compaction. */
export const COMPACT_SHARE = 0.7

/**
 * The token count that starts a compaction for this window.
 * @param {number} window
 */
export const compact_mark = window => Math.min(COMPACT_TOKENS, window * COMPACT_SHARE)

/**
 * @param {{ tokens: number | null, contextWindow: number } | undefined} usage
 */
export const should_compact = usage =>
  usage?.tokens != null && usage.contextWindow > 0 && usage.tokens >= compact_mark(usage.contextWindow)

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
