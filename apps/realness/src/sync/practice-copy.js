import { mirror } from './mirror.js'

/**
 * e2: the cloud as a view that only reads; put and delete throw.
 * @param {{ walk: Function, get: Function }} store
 */
export const read_only = store => ({
  walk: folder => store.walk(folder),
  get: (key, options) => store.get(key, options),
  put: key => {
    throw new Error(`read only: put ${key}`)
  },
  delete: key => {
    throw new Error(`read only: delete ${key}`)
  }
})

/**
 * e1: fill a scratch folder with exactly the cloud files, one way, and say how
 * many each side holds. A dry run counts the cloud files and copies nothing.
 * @param {{ walk: Function, get: Function }} from the cloud
 * @param {{ walk: Function, put: Function, delete: Function }} to the practice copy
 * @param {{ write?: boolean }} [options]
 */
export const practice_copy = async (from, to, { write = false } = {}) => {
  const result = await mirror(read_only(from), to, { write })
  return {
    cloud: result.files,
    copies: result.copies.length,
    copied: result.copied,
    copy: Object.keys(await to.walk('')).length
  }
}
