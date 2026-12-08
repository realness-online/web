/**
 * a5: the files that wait in a person's quarantine, and their verdicts. The
 * sync server lists them on `quarantine/Waiting.html`; the person approves
 * or rejects each one.
 */
import { read_items } from '#root/lib/items.js'

/** The event the Waiting list sends with its new count. */
export const WAITING_COUNT = 'realness-waiting-count'

/** Tell the page how many files wait now. */
export const announce_count = (/** @type {number} */ count) =>
  globalThis.dispatchEvent(new CustomEvent(WAITING_COUNT, { detail: count }))

/**
 * @param {string | null} token
 * @returns {Record<string, string>}
 */
const headers = token => (token ? { authorization: `Bearer ${token}` } : {})

/**
 * The changes waiting for `me`, newest first. None when the page is absent.
 * @param {string | null} token
 * @param {string} me as `/+1628...`
 * @returns {Promise<Record<string, string>[]>}
 */
export const load_waiting = async (token, me) => {
  if (!me) return []
  const response = await fetch(
    `/v1/people/${me.slice(1)}/quarantine/Waiting.html`,
    { headers: headers(token) }
  )
  if (!response.ok) return []
  return read_items(await response.text(), 'change')
}

/**
 * The text a waiting write holds, to look at before deciding.
 * @param {string | null} token
 * @param {{ held?: string }} change
 * @returns {Promise<string>}
 */
export const held_text = async (token, { held = '' }) => {
  if (!held.startsWith('people/')) return ''
  const response = await fetch(`/v1/${held}`, { headers: headers(token) })
  return response.ok ? response.text() : ''
}

/**
 * Approve or reject one waiting change.
 * @param {string | null} token
 * @param {'approve' | 'reject'} verdict
 * @param {{ path: string, at: string }} change
 * @returns {Promise<boolean>} whether the server took it
 */
export const decide = async (token, verdict, { path, at }) => {
  const response = await fetch(`/v1/quarantine/${verdict}`, {
    method: 'POST',
    headers: { ...headers(token), 'content-type': 'application/json' },
    body: JSON.stringify({ path, at })
  })
  return response.ok
}
