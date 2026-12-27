/**
 * A key command on a dead key, such as Option+` on a Mac, still starts an
 * accent composition that preventDefault cannot stop. Undo the text that
 * composition leaves, so a command never types into an input.
 * @param {Document} [doc]
 */
export const drop_dead_key_text = (doc = document) => {
  /** @type {{ field: HTMLInputElement | HTMLTextAreaElement, value: string, start: number | null, end: number | null } | null} */
  let before = null
  const stop = () => {
    doc.removeEventListener('compositionstart', on_start, true)
    doc.removeEventListener('compositionend', on_end, true)
    doc.removeEventListener('keydown', on_key, true)
  }
  /** @param {Event} event */
  const on_start = event => {
    const field = /** @type {HTMLInputElement} */ (event.target)
    if (!('value' in field)) return stop()
    before = {
      field,
      value: field.value,
      start: field.selectionStart,
      end: field.selectionEnd
    }
  }
  /** @param {Event} event */
  const on_end = event => {
    stop()
    if (!before || before.field !== event.target) return
    const { field, value, start, end } = before
    field.value = value
    field.setSelectionRange(start, end)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const on_key = () => {
    if (!before) stop()
  }
  doc.addEventListener('compositionstart', on_start, true)
  doc.addEventListener('compositionend', on_end, true)
  doc.addEventListener('keydown', on_key, true)
}
