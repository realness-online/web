/**
 * A written poster is a new item, so it takes a new itemid. A copy that keeps
 * the source itemid makes two files claim one address.
 */

const POSTER_ID = /itemid="(\/[^/"]+\/posters\/)[^"/]+"/g

/**
 * The SVG with each poster id renamed under its own prefix. `now` seeds the
 * new numbers, so a run is repeatable.
 * @param {string} svg
 * @param {number} [now]
 */
export const mint_itemid = (svg, now = Date.now()) => {
  let next = now
  return svg.replace(POSTER_ID, (_, prefix) => `itemid="${prefix}${++next}"`)
}
