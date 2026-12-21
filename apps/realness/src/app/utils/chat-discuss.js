import { ref } from 'vue'

/** A draft chat should pick up on its next open, set by Discuss on a card. */
export const chat_discuss = ref('')

/** Open chat about one item without leaving the card's list. */
export const discuss_item = (title, link = '') => {
  chat_discuss.value = link
    ? `About "${title}" (${link}): `
    : `About "${title}": `
}

/** Ask chat where a plan was left, from past sessions. */
export const recall_item = (title, link = '') => {
  chat_discuss.value = `Where did we leave "${title}"${link ? ` (${link})` : ''}? Search past sessions with remember, then name the next step.`
}
