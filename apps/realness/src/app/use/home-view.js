import { current_user } from '@/utils/serverless'
import { home_view } from '@/utils/preference'
import { computed, nextTick as next_tick, ref } from 'vue'

const CARDS =
  "article[aria-label='Dashboard'] > section, section[itemprop='hasPart']"

const DISPLAY_BEGINS = '(min-width: 80rem)'

/** Pane arrangements; page shortcuts select their routes. */
export const HOME_VIEWS = [
  'thoughts',
  'chat-thoughts',
  'chat',
  'chat-tui',
  'tui'
]
const NARROW_VIEWS = ['thoughts', 'chat']

/** Option+`: chat in or out, beside whatever else is showing. */
const WITH_OR_WITHOUT_CHAT = {
  thoughts: 'chat-thoughts',
  'chat-thoughts': 'thoughts',
  chat: 'thoughts',
  'chat-tui': 'tui',
  tui: 'chat-tui'
}

/** Whether the screen is wide enough for panes side by side; shared by every caller. */
export const wide = ref(false)
let measuring = false
const measure = () => {
  if (measuring || typeof window === 'undefined' || !window.matchMedia) return
  measuring = true
  const query = window.matchMedia(DISPLAY_BEGINS)
  wide.value = query.matches
  query.addEventListener?.('change', event => {
    wide.value = event.matches
  })
}

/** When chat last opened or closed, so toggles can hand the motion off. */
export const chat_toggled_at = ref(0)

/** A wanted view as this screen can show it. */
export const fit_view = (wanted, is_wide) => {
  const view = String(wanted ?? '')
  if (is_wide) return HOME_VIEWS.includes(view) ? view : 'thoughts'
  return view.startsWith('chat') ? 'chat' : 'thoughts'
}

export const use_home_view = () => {
  measure()
  const signed_in = computed(() => Boolean(current_user.value))
  const views = computed(() => {
    if (!signed_in.value) return ['thoughts']
    return wide.value ? HOME_VIEWS : NARROW_VIEWS
  })
  const view = computed(() =>
    signed_in.value ? fit_view(home_view.value, wide.value) : 'thoughts'
  )
  measure()
  const shows = computed(() => ({
    thoughts: view.value === 'thoughts' || view.value === 'chat-thoughts',
    chat: view.value.startsWith('chat'),
    tui: view.value.endsWith('tui')
  }))
  const set_view = wanted => {
    home_view.value = wanted
  }
  const toggle_chat = () => {
    chat_toggled_at.value = Date.now()
    const change = () => set_view(WITH_OR_WITHOUT_CHAT[view.value])
    const root = globalThis.document?.documentElement
    if (!root?.ownerDocument.startViewTransition || !root.querySelector(CARDS))
      return change()
    root.toggleAttribute('data-chat-moving', true)
    root.ownerDocument
      .startViewTransition(async () => {
        change()
        await next_tick()
      })
      .finished.finally(() => root.removeAttribute('data-chat-moving'))
  }
  /** Beside chat, thoughts or the terminal. */
  const toggle_side = () =>
    set_view(view.value === 'chat-tui' ? 'chat-thoughts' : 'chat-tui')

  return {
    view,
    views,
    shows,
    wide,
    set_view,
    toggle_chat,
    toggle_side
  }
}
