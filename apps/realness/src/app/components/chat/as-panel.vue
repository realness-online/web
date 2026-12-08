<script setup>
  import { use_chat } from '@/use/chat'
  import { use_home_view } from '@/use/home-view'
  import AsChatFooter from '@/components/chat/as-chat-footer.vue'
  import Icon from '@/components/icon.vue'
  import AsConnectionFeedback from '@/components/chat/as-connection-feedback.vue'
  import AsConversation from '@/components/chat/as-conversation.vue'
  import AsBuyCredit from '@/components/pay/as-buy-credit.vue'
  import { pay_offer } from '@/utils/chat'
  import { info } from '@/utils/preference'
  import { use_deferred_flag } from '@/use/deferred-unmount'
  import { page_context } from '@/utils/chat-context'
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
  import { WAITING_COUNT, load_waiting } from '@/utils/waiting'
  import { settled_token } from '@/utils/settled-user'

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
  const waiting = ref(0)
  const waited = ref('')
  const file_waiting = (/** @type {Event} */ event) => {
    waiting.value += 1
    waited.value = /** @type {CustomEvent} */ (event).detail
  }
  const recount = (/** @type {Event} */ event) => {
    waiting.value = /** @type {CustomEvent} */ (event).detail
    if (!waiting.value) waited.value = ''
  }
  const count_waiting = async () => {
    const { me } = localStorage
    if (!me || me === '/+') return
    waiting.value = (await load_waiting(await settled_token(), me)).length
  }
  on_mounted(() => {
    void count_waiting().catch(() => {})
    globalThis.addEventListener(FILE_WAITING, file_waiting)
    globalThis.addEventListener(WAITING_COUNT, recount)
    fit_viewport()
    globalThis.visualViewport?.addEventListener('resize', fit_viewport)
    globalThis.visualViewport?.addEventListener('scroll', fit_viewport)
    globalThis.addEventListener(PLAN_MADE, open_plan)
  })
  on_before_unmount(() => {
    globalThis.visualViewport?.removeEventListener('resize', fit_viewport)
    globalThis.visualViewport?.removeEventListener('scroll', fit_viewport)
    globalThis.removeEventListener(PLAN_MADE, open_plan)
    globalThis.removeEventListener(FILE_WAITING, file_waiting)
    globalThis.removeEventListener(WAITING_COUNT, recount)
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

  watch(
    () => [shows.value.chat, props.actor, chat.starting.value],
    async ([open]) => {
      if (!open) return
      if (!started) {
        started = true
        after_slide().then(() => chat.watch())
      }
      await next_tick()
      talk.value?.focus()
      talk.value?.to_end()
    },
    { immediate: true }
  )

  const on_reveal = event => {
    if (event.propertyName === 'visibility' && shows.value.chat)
      talk.value?.focus()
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
  watch(
    () => [shows.value.chat, route?.fullPath],
    async () => {
      await next_tick()
      page_plan.value = route ? page_context(route).title : ''
    },
    { immediate: true }
  )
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

  const retry = () => chat.retry()
  const mark_chat = () => {
    const root = document.documentElement
    root.toggleAttribute('data-chat-open', shows.value.chat)
    root.toggleAttribute(
      'data-chat-beside',
      shows.value.chat && view.value !== 'chat'
    )
  }
  on_mounted(mark_chat)
  watch(() => [shows.value.chat, view.value], mark_chat)
  on_before_unmount(() => {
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
    @keydown="on_key"
    @transitionstart.self="on_reveal"
    @transitionend.self="on_reveal">
    <header>
      <h1>Chat</h1>
      <router-link
        id="chat-vault"
        to="/vault"
        replace
        :aria-label="waiting ? `Vault, ${waiting} waiting` : 'Vault'"
        :title="waiting ? `Vault, ${waiting} waiting` : 'Vault'"
        ><icon name="vault" /><template v-if="waiting">{{ waiting }}</template>
      </router-link>
      <slot />
    </header>
    <as-conversation ref="talk" :chat="chat" />
    <aside aria-label="Status">
      <p v-if="waited" role="status">
        <code>{{ waited }}</code> waits for you in Vault
      </p>
      <as-chat-footer
        :plan="plan"
        :branch="branch"
        :branch_level="shown_footer?.branch_level"
        :parts="footer_parts" />
      <section
        v-if="chat.taken.value"
        data-taken
        aria-label="Chat in another tab">
        <p>Another tab is using this chat.</p>
        <button type="button" @click="chat.take_back()">Use here</button>
      </section>
      <as-connection-feedback
        v-if="failed"
        :problem="chat.connection_problem.value"
        :progress="chat.startup_events.value.at(-1)"
        @retry="retry" />
      <p role="status">{{ status_line.text }}</p>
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
      & > #chat-vault {
        display: flex;
        align-items: center;
        gap: base-line * 0.25;
        color: var(--accent);
        text-decoration: none;
        & > svg {
          width: base-line;
          height: base-line;
          fill: currentColor;
        }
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
      &:not(:has(> section, > p:not(:empty), > footer, > #fps)) {
        min-block-size: 0;
        padding-block: 0;
      }
      & > section[data-taken] {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: base-line;
        padding: (base-line / 2) base-line;
        & > p {
          margin: 0;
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
    aside#chat-panel > aside:not(:has(> section, > p:not(:empty), > footer, > #fps)) {
      display: none;
    }
    aside#chat-panel > aside {
      display: flex;
      flex-direction: column;
      justify-content: center;
      flex: 0 0 auto;
      block-size: 'calc(%s + 2px)' % (base-line * 2);
      min-block-size: 'calc(%s + 2px)' % (base-line * 2);
      &:has(> p:not(:empty)), &:has(> section), &:has(> footer) {
        block-size: auto;
        min-block-size: base-line * 3;
      }
    }
  }
  @media (max-width: (display-begins / 2)) {
    html[data-chat-open],
    html[data-chat-open] body {
      overflow: hidden;
      overscroll-behavior: none;
    }
    aside#chat-panel {
      overscroll-behavior: contain;
      inset-block: auto;
      top: var(--visible-top, 0px);
      block-size: var(--visible-height, 100dvh);
    }
    aside#chat-panel > aside {
      margin-block-end: var(--base-line);
    }
    aside#chat-panel > form[data-chat] > div.working-border {
      & > div {
        width: base-line * 8;
        height: base-line * 2;
        filter: drop-shadow(0 0 (base-line / 2) var(--accent));
      }
    }
    aside#chat-panel > header {
      padding-block: var(--base-line);
    }
  }
  @media (min-width: display-begins) {
    :root[data-chat-beside] footer[data-footer-visible] {
      left: 'calc(50% + %s)' % (page-width / 2);
    }
  }
</style>
