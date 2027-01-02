const POSTER_ITEMID = /^\/\+\d+\/posters\/(\d+)$/

/**
 * Whether an article's `img` names a poster by itemid.
 * @param {unknown} img
 * @returns {img is string}
 */
export const is_poster_itemid = img =>
  typeof img === 'string' && POSTER_ITEMID.test(img)

/**
 * The file a poster sits at in a build: `<created>.svg` for a poster itemid,
 * else the name as given.
 * @param {string} img
 */
export const poster_name = img => {
  const created = POSTER_ITEMID.exec(img)?.[1]
  return created ? `${created}.svg` : img
}
