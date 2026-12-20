import { ref } from 'vue'

/** A draft chat should pick up on its next open, set by Discuss on a card. */
export const chat_discuss = ref('')

/** Open chat about one item without leaving the card's list. */
export const discuss_item = (title, link = '') => {
  chat_discuss.value = link
    ? `About "${title}" (${link}): `
    : `About "${title}": `
}
