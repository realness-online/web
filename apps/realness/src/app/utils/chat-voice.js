import {
  DEFAULT_VOICE,
  VOICE_PAGE,
  read_voice,
  with_voice
} from '#root/lib/voice.js'

/**
 * Chat's text with the voice the person picked. The page is read again in
 * the background each turn; the turn after a change uses it.
 * @param {string} text
 * @param {{ owner: () => string | undefined, store: { url: Function, fetch_file: Function } | null }} where
 */
export const voiced = (text, { owner, store }) => {
  let voice = DEFAULT_VOICE
  const refresh = async () => {
    const me = owner()
    if (!me || !store) return
    const response = await store
      .url(`people/${me}/${VOICE_PAGE}`)
      .then(address => store.fetch_file(address))
    if (response.ok) voice = read_voice(await response.text())
  }
  const ready = refresh().catch(() => {})
  return {
    ready,
    text: () => {
      const now = with_voice(text, voice)
      refresh().catch(() => {})
      return now
    }
  }
}
