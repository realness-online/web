<script setup>
  import { use_chat } from '@/use/chat'
  import { use_home_view } from '@/use/home-view'
  import AsChatFooter from '@/components/chat/as-chat-footer.vue'
  import AsConnectionFeedback from '@/components/chat/as-connection-feedback.vue'
  import AsConversation from '@/components/chat/as-conversation.vue'
  import AsBuyCredit from '@/components/pay/as-buy-credit.vue'
  import { pay_offer } from '@/utils/chat'
  import { info } from '@/utils/preference'
  import { use_deferred_flag } from '@/use/deferred-unmount'
  import { page_context } from '@/utils/chat-context'
  import { chat_discuss } from '@/utils/chat-discuss'
  import { hold_swipes } from '@/utils/chat-swipe'
  import {
    computed,
    defineAsyncComponent as define_async_component,
    inject,
    nextTick as next_tick,
    onBeforeUnmount as on_before_unmount,
    onMounted as on_mounted,
    ref,
    toRef as to_ref,
    watch
  } from 'vue'
  import { useRoute as use_route, useRouter as use_router } from 'vue-router'
  import { FILE_WAITING, PLAN_MADE } from '@/utils/chat-plan'
  import { WAITING_COUNT } from '@/utils/waiting'

  const props = defineProps({
    actor: { type: String, default: null },
    startup_id: { type: String, default: null },
    follows_actor: { type: Boolean, default: false }
  })
  const emit = defineEmits(['leave'])

  /** Fit the panel to the visible viewport, so the phone keyboard cannot slide it away. */
  const panel = ref(null)
  /** A covered area smaller than this is browser chrome, not a keyboard. */
  const KEYBOARD_GAP = 180
  const fit_viewport = () => {
    const visible = globalThis.visualViewport
    if (!visible || !panel.value) return
    const covered =
      document.documentElement.clientHeight -
      (visible.offsetTop + visible.height)
    if (covered < KEYBOARD_GAP) {
      panel.value.style.removeProperty('--visible-top')
      panel.value.style.removeProperty('--visible-height')
      return
    }
    panel.value.style.setProperty('--visible-top', `${visible.offsetTop}px`)
    panel.value.style.setProperty('--visible-height', `${visible.height}px`)
  }
  const router = use_router()
  const open_plan = (/** @type {Event} */ event) =>
    router.push(`/vault${/** @type {CustomEvent} */ (event).detail}`)
  const waited = ref('')
  const file_waiting = (/** @type {Event} */ event) => {
    waited.value = /** @type {CustomEvent} */ (event).detail
  }
  /** Nothing waits any more, so chat stops naming a file. */
  const cleared = (/** @type {Event} */ event) => {
    if (!(/** @type {CustomEvent} */ (event).detail)) waited.value = ''
  }
  let release_swipes = () => {}
  on_mounted(() => {
    release_swipes = hold_swipes(panel.value)
    globalThis.addEventListener(FILE_WAITING, file_waiting)
    globalThis.addEventListener(WAITING_COUNT, cleared)
    fit_viewport()
    globalThis.visualViewport?.addEventListener('resize', fit_viewport)
    globalThis.visualViewport?.addEventListener('scroll', fit_viewport)
    globalThis.addEventListener(PLAN_MADE, open_plan)
  })
  on_before_unmount(() => {
    release_swipes()
    globalThis.visualViewport?.removeEventListener('resize', fit_viewport)
    globalThis.visualViewport?.removeEventListener('scroll', fit_viewport)
    globalThis.removeEventListener(PLAN_MADE, open_plan)
    globalThis.removeEventListener(FILE_WAITING, file_waiting)
    globalThis.removeEventListener(WAITING_COUNT, cleared)
  })

  const AsFps = define_async_component(() => import('@/components/as-fps.vue'))
  const route = use_route()
  const { view, shows } = use_home_view()
  const { mounted: fps_mounted, leaving: fps_leaving } = use_deferred_flag(
    () => info.value && shows.value.chat
  )
  const talk = ref(null)
  const chat = use_chat(to_ref(props, 'actor'), {
    on_change: () => talk.value?.to_end(),
    set_working: inject('set_working', () => {}),
    get_startup_id: () => props.startup_id,
    follows_actor: () => props.follows_actor,
    get_context: () => (route ? page_context(route) : null)
  })
  let started = false
  /** What chat last watched: the browser Explorer, or one actor's Pi. */
  let watched = ''

  const after_slide = async () => {
    await new Promise(resolve => {
      requestAnimationFrame(resolve)
    })
    const moving = (panel.value?.getAnimations({ subtree: true }) ?? []).filter(
      animation =>
        Number.isFinite(animation.effect?.getComputedTiming().endTime)
    )
    await Promise.allSettled(moving.map(animation => animation.finished))
  }

  const watch_mode = () =>
    props.follows_actor ? `actor:${props.actor ?? ''}` : 'browser'
  watch(
    () => [
      shows.value.chat,
      props.actor,
      props.follows_actor,
      chat.starting.value
    ],
    async ([open]) => {
      if (!open) return
      const mode = watch_mode()
      const ready = !props.follows_actor || Boolean(props.actor)
      if (!started || (ready && mode !== watched)) {
        const leaving_browser =
          started && watched === 'browser' && mode !== 'browser'
        started = true
        watched = mode
        after_slide().then(async () => {
          if (leaving_browser) await chat.stop_browser()
          await chat.watch()
        })
      }
      await next_tick()
      talk.value?.to_end()
    },
    { immediate: true }
  )

  watch(chat_discuss, () => {
    if (!chat_discuss.value) return
    chat.draft.value = chat_discuss.value
    chat_discuss.value = ''
  })

  /** Chat opens unfocused; an Enter pressed right after focuses the message. */
  let enter_focuses = false
  watch(
    () => shows.value.chat,
    open => {
      enter_focuses = open
    }
  )

  /** @param {KeyboardEvent} event */
  const on_first_key = event => {
    if (!enter_focuses) return
    enter_focuses = false
    const plain =
      event.key === 'Enter' &&
      !event.isComposing &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    if (!plain) return
    event.preventDefault()
    event.stopImmediatePropagation()
    talk.value?.focus()
  }

  const on_first_click = () => {
    enter_focuses = false
  }

  /** Escape leaves chat; Cmd+K clears its view, as in the TUI. */
  const on_key = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      emit('leave')
    }
    if (event.metaKey && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      chat.clear()
    }
  }

  const failed = computed(() => Boolean(chat.connection_problem.value))
  const shown_footer = computed(() => chat.footer.value)
  /** Chat alone has no Pi actor, so the page's own plan names the row. */
  const page_plan = ref('')
  /** @type {MutationObserver | undefined} */
  let title_watch
  const read_title = () => {
    const title = route ? page_context(route).title : ''
    const named = title !== route?.path
    page_plan.value = named ? title : ''
    if (named) title_watch?.disconnect()
    return named
  }
  watch(
    () => [shows.value.chat, route?.fullPath],
    async () => {
      title_watch?.disconnect()
      await next_tick()
      if (read_title()) return
      title_watch = new MutationObserver(read_title)
      title_watch.observe(document.body, { childList: true, subtree: true })
    },
    { immediate: true }
  )
  on_before_unmount(() => title_watch?.disconnect())
  const plan = computed(() => shown_footer.value?.plan || page_plan.value)
  const branch = computed(() => shown_footer.value?.branch ?? null)
  const footer_parts = computed(() => shown_footer.value?.parts ?? [])
  const status_line = computed(() =>
    pay_offer(
      failed.value || chat.status.value === 'Starting...'
        ? ''
        : chat.status.value
    )
  )

  const hushed = ref('')
  watch(
    () => chat.draft.value,
    (draft, before) => {
      const shown = chat.status.value
      if (draft && !before && shown === chat.passing?.value)
        hushed.value = shown
    }
  )

  const retry = () => chat.retry()
  const mark_chat = () => {
    const root = document.documentElement
    root.toggleAttribute('data-chat-open', shows.value.chat)
    root.toggleAttribute(
      'data-chat-beside',
      shows.value.chat && view.value !== 'chat'
    )
  }
  on_mounted(() => {
    mark_chat()
    window.addEventListener('keydown', on_first_key, { capture: true })
    window.addEventListener('pointerdown', on_first_click, { capture: true })
  })
  watch(() => [shows.value.chat, view.value], mark_chat)
  on_before_unmount(() => {
    window.removeEventListener('keydown', on_first_key, { capture: true })
    window.removeEventListener('pointerdown', on_first_click, {
      capture: true
    })
    chat.stop()
    document.documentElement.removeAttribute('data-chat-open')
    document.documentElement.removeAttribute('data-chat-beside')
  })
</script>

<template>
  <aside
    id="chat-panel"
    ref="panel"
    aria-label="Chat"
    :data-open="shows.chat || undefined"
    :data-alone="view === 'chat' || undefined"
    :inert="!shows.chat || undefined"
    @keydown="on_key">
    <header>
      <h1>Chat</h1>
      <slot />
    </header>
    <as-conversation ref="talk" :chat="chat">
      <template #place>
        <p
          role="status"
          :data-hushed="
            (status_line.text && status_line.text === hushed) || undefined
          ">
          {{ status_line.text }}
        </p>
        <p v-if="plan || branch" data-place>
          <span v-if="plan" data-plan>{{ plan }}</span>
          <span
            v-if="branch"
            data-branch
            :data-level="shown_footer?.branch_level">
            ({{ branch }})
          </span>
        </p>
      </template>
    </as-conversation>
    <aside aria-label="Status">
      <p v-if="waited" role="status">
        <code>{{ waited }}</code> waits for you in Vault
      </p>
      <as-chat-footer :parts="footer_parts" />
      <section
        v-if="chat.taken.value"
        data-taken
        aria-label="Chat in another tab">
        <p>Open in another tab</p>
        <button type="button" @click="chat.take_back()">Use here</button>
      </section>
      <as-connection-feedback
        v-if="failed"
        :problem="chat.connection_problem.value"
        :progress="chat.startup_events.value.at(-1)"
        @retry="retry" />
      <as-buy-credit v-if="status_line.offer" />
      <as-fps v-if="fps_mounted" :data-leaving="fps_leaving || undefined" />
    </aside>
  </aside>
</template>

<style lang="stylus">
  aside#chat-panel {
    chat-width = page-width
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 11;
    inline-size: 'min(100%, %s)' % chat-width;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    background: var(--surface);
    border-inline-end: round(base-line * 0.1, 2) solid var(--code-surface);
    translate: -100% 0;
    visibility: hidden;
    transition-property: translate, visibility, inline-size, padding-inline;
    transition-duration: var(--duration-subject, 0.3s);
    transition-timing-function: var(--ease-settle, ease-in-out);
    &[data-open] {
      translate: 0 0;
      visibility: visible;
    }
    &[data-alone] {
      inline-size: 100%;
      padding-inline: 'max(0px, calc((100% - %s) / 2))' % chat-width;
      border-inline-end: 0;
    }
    @media (prefers-reduced-motion: reduce) {
      transition-duration: 0.01ms;
    }
    & > header {
      box-sizing: border-box;
      min-block-size: var(--header-size);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: base-line;
      & > h1 {
        margin: 0;
        line-height: 1;
        color: var(--muted-text);
      }
      & > :last-child {
        margin-inline-start: auto;
      }
    }
    & > ol[data-chat] {
      flex: 10000 1 0;
      min-block-size: 0;
      max-block-size: 1440px;
    }
    & > aside {
      display: block;
      container: chat-buffer / size;
      contain: strict;
      flex: 1 1 0;
      min-block-size: base-line * 4.5;
      margin: 0 base-line base-line;
      border-radius: base-line;
      background: var(--code-surface);
      overflow: auto;
      &:not(:has(> section)):not(:has(> p:not(:empty))):not(:has(> footer)):not(:has(> #fps)) {
        min-block-size: 0;
        padding-block: 0;
      }
      & > section[data-taken] {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: (base-line / 2);
        padding: (base-line / 4) base-line;
        font-size: smaller;
        & > p {
          margin: 0;
        }
        & > button {
          padding: (base-line / 4) (base-line / 2);
        }
      }
      & > section[aria-label='Connection status'] {
        flex-direction: row;
        flex-wrap: wrap;
        justify-content: flex-start;
        gap: (base-line / 2) base-line;
        padding: (base-line / 2) base-line;
        text-align: start;
        background: none;
      }
      & > p {
        margin: 0;
        padding: (base-line / 2) base-line;
        &:empty {
          display: none;
        }
      }
    }
  }
  @media (orientation: portrait) {
    aside#chat-panel > aside {
      box-sizing: border-box;
      padding-block: base-line * 0.5;
      & > aside#fps {
        margin-block: base-line * 0.75;
      }
    }
  }
  @media (orientation: landscape), (max-width: (display-begins / 2)) {
    aside#chat-panel > aside:not(:has(> section)):not(:has(> p:not(:empty))):not(:has(> #fps)) {
      display: none;
    }
    aside#chat-panel > aside {
      display: flex;
      flex-direction: column;
      justify-content: center;
      flex: 0 0 auto;
      block-size: auto;
      min-block-size: 0;
      contain: layout style;
      container-type: normal;
    }
    aside#chat-panel > aside[aria-label='Status'] > footer[aria-label='Plan and session'] {
      display: none;
    }
  }
  @media (max-width: (display-begins / 2)) {
    :root[data-chat-open],
    :root[data-chat-open][data-thoughts-hidden],
    :root[data-chat-open] body {
      overflow: visible;
      overscroll-behavior: none;
    }
    aside#chat-panel {
      overflow: hidden;
      overscroll-behavior: contain;
      touch-action: none;
      inset-block: auto;
      top: 0;
      bottom: 0;
      block-size: auto;
      padding-bottom: 0;
    }
    aside#chat-panel > header {
      order: 0;
      padding-block: var(--base-line);
    }
    aside#chat-panel > ol[data-chat],
    aside#chat-panel > form[data-chat] textarea,
    aside#chat-panel > form[data-chat] > menu {
      touch-action: pan-y;
    }
    aside#chat-panel > ol[data-chat] {
      order: 1;
    }
    aside#chat-panel > aside {
      order: 2;
      margin: 0 base-line;
    }
    aside#chat-panel > form[data-chat] {
      order: 3;
      margin-block-start: auto;
      padding: (base-line / 2) base-line;
      padding-block-end: (base-line * 1.5);
      & > div.working-border {
        inset-block: (base-line / 2) (base-line * 1.5);
        & > div {
          width: base-line * 8;
          height: base-line * 2;
          filter: drop-shadow(0 0 (base-line / 2) var(--accent));
        }
      }
    }
  }
  @media (min-width: display-begins) {
    :root[data-chat-beside] main#realness > footer[data-footer-visible] {
      left: 'calc(50% + %s)' % (page-width / 2);
    }
  }
</style>
