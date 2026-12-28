/**
 * A state machine from its allowed moves.
 * @template {string} S
 * @param {{ [K in S]: NoInfer<S>[] }} moves each state and the states it may move to
 */
export const machine = moves => {
  const states = /** @type {{ readonly [K in S]: K }} */ (
    Object.freeze(Object.fromEntries(Object.keys(moves).map(s => [s, s])))
  )
  /**
   * @param {string} from
   * @param {S} to
   * @returns {S}
   */
  const move = (from, to) => {
    if (from !== to && !moves[from]?.includes(to))
      throw new Error(`No move from ${from} to ${to}`)
    return to
  }
  /** @param {unknown} state */
  const is = state => typeof state === 'string' && Object.hasOwn(moves, state)
  return { states, move, is }
}
