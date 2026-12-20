/**
 * a4: which chat writes skip quarantine. A person's own chat may write or edit
 * markdown inside their own vault, under 1 MB, with no Mac to check it. Code,
 * HTML, SVG, other files, deletes, renames, and anything an actor does on its
 * own still wait in quarantine.
 */

/** The header a person's chat writes carry. */
export const CHAT_HEADER = 'x-realness-from'

/** The folder chat writes wait in. */
export const CHAT_ACTOR = 'chat'

/** The largest file that goes straight through: 1 MB. */
export const STRAIGHT_BYTES = 1_048_576

const VAULT_FILE = /(?:^|\/)vault\/(.+)$/

/**
 * Where a file sits inside the vault, as `Projects/a.md`; null outside it.
 * @param {string} [path]
 * @returns {string | null}
 */
export const vault_place = (path = '') => {
  const place = VAULT_FILE.exec(path)?.[1] ?? null
  if (!place || place.split('/').some(part => part === '..' || part === '.'))
    return null
  return place
}

/**
 * Whether a chat write goes straight to the person's cloud vault.
 * @param {{ path?: string, bytes: number }} write
 */
export const goes_straight = ({ path, bytes }) =>
  vault_place(path)?.endsWith('.md') === true && bytes <= STRAIGHT_BYTES

const SESSION = /^people\/\+\d+\/vault\/Sessions\/[^/]+\.html\.gz$/

/**
 * Whether a box's chat session save goes straight to its owner's vault.
 * @param {{ path?: string, action?: string }} write
 */
export const session_write = ({ path = '', action }) =>
  action === 'write' && SESSION.test(path)
