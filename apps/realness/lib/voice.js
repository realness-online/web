import { item_html, read_item } from './items.js'

/**
 * The language standard the agent writes to. The choice lives in the
 * person's vault/Voice.html; pi and web chat both read it.
 * @type {Record<string, string>}
 */
export const VOICES = {
  plain: 'Write to ISO 24495-1:2023 plain language.',
  'ste-80': 'Write 80% of the way to ASD-STE100 (Simple Technical English).',
  off: ''
}
export const DEFAULT_VOICE = 'plain'
export const VOICE_PAGE = 'vault/Voice.html'

const VOICE_LINE =
  /^Write (?:to ISO 24495|80% of the way to ASD-STE100).*(\n?)/m

/**
 * @param {string} text
 * @param {string} voice
 */
export const with_voice = (text, voice) => {
  if (!VOICE_LINE.test(text)) return text
  const line = VOICES[voice] ?? VOICES[DEFAULT_VOICE]
  return text.replace(VOICE_LINE, (_, end) => (line ? `${line}${end}` : ''))
}

/** @param {string} html */
export const read_voice = html => {
  const voice = read_item(html, 'voice')?.voice
  return voice in VOICES ? voice : DEFAULT_VOICE
}

/** @param {string} voice */
export const voice_page = voice => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Voice</title>
</head>
<body>
<main>
<h1>Voice</h1>
${item_html('voice', { voice })}<p>The language standard the agent writes to: <strong>plain</strong> (ISO 24495-1:2023), <strong>ste-80</strong> (80% of ASD-STE100), or <strong>off</strong>. Change it with <code>/voice</code>.</p>
</main>
</body>
</html>
`
