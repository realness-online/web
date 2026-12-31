/**
 * w1: chat's one file of instructions: who it is, how it works, and how to
 * read the page each message carries.
 */
import chat from '@/content/chat.md?raw'
import { unwrap } from './unwrap.js'

export const EXPLORER_CHAT = unwrap(chat)
