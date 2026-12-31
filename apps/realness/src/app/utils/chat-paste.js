const MAX_LINES = 10
const MAX_CHARS = 1000

/**
 * A long message reads as one line, the way Pi's editor shows a paste.
 * @param {string} text
 * @returns {string | null} The label, or null when the text is short
 */
export const paste_label = text => {
  const lines = text.split('\n').length
  if (lines > MAX_LINES) return `Pasted text · ${lines} lines`
  if (text.length > MAX_CHARS) return `Pasted text · ${text.length} characters`
  return null
}
