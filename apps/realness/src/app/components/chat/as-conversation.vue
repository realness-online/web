<script setup>
  import Icon from '@/components/icon.vue'
  import AsAgo from '@/components/chat/as-ago.vue'
  import WorkingBorder from '@/components/working-border.vue'
  import { message_html } from '@/utils/message-markdown'
  import { create_parts } from '@/utils/chat-parts'
  import { paste_label } from '@/utils/chat-paste'
  import { matching_commands } from '@/utils/chat-commands'
  import { is_at_end, is_far_from_end } from '@/utils/chat-scroll'
  import { use_row_window } from '@/use/row-window'
  import {
    computed,
    inject,
    nextTick as next_tick,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref,
    watch
  } from 'vue'

  const props = defineProps({
    chat: { type: Object, required: true }
  })

  const list = ref(null)
  const input = ref(null)
  /** Reading the newest message, so new ones may follow it. */
  const at_end = ref(true)
  /** A screen or more above the newest message: show the jump. */
  const far = ref(false)

  const LINE = 24
  const LINE_CHARS = 70
  const CODE_BLOCK = 110
  /** A turn's height before it is drawn, guessed from its text. */
  const estimate = index => {
    const text = props.chat.messages.value[index]?.text ?? ''
    const fences = text.match(/```/g)?.length ?? 0
    return (
      LINE * (2 + Math.ceil(text.length / LINE_CHARS)) +
      CODE_BLOCK * Math.floor(fences / 2)
    )
  }
  const win = use_row_window(list, {
    count: () => props.chat.messages.value.length,
    estimate
  })

  /**
   * Each turn's HTML, parsed once per text, never on a key press; a streamed
   * reply replaces its own entry.
   * @type {Map<number, { text: string, html: string }>}
   */
  const parsed = new Map()
  const html_of = (index, text) => {
    const cached = parsed.get(index)
    if (cached?.text === text) return cached.html
    const html = message_html(text)
    parsed.set(index, { text, html })
    return html
  }
  const drawn = computed(() => {
    const { start, end } = win.range.value
    const messages = props.chat.messages.value
    const rows = []
    for (let index = start; index < end; index++)
      rows.push({
        index,
        message: messages[index],
        html: html_of(index, messages[index].text),
        pasted:
          messages[index].sender === 'You'
            ? paste_label(messages[index].text ?? '')
            : null
      })
    return rows
  })

  const to_end = async () => {
    await next_tick()
    at_end.value = true
    far.value = false
    await win.scroll_to_index(props.chat.messages.value.length - 1, {
      align: 'end'
    })
  }

  const on_scroll = () => {
    if (!list.value) return
    at_end.value = is_at_end(list.value)
    far.value = is_far_from_end(list.value)
  }

  const send = () => {
    at_end.value = true
    far.value = false
    return props.chat.send()
  }

  /** Shift+Option+Return sends "continue" and keeps the draft. */
  const send_continue = async event => {
    event.preventDefault()
    const kept = props.chat.draft.value
    props.chat.draft.value = 'continue'
    await send()
    props.chat.draft.value = kept
  }

  const draw_parts = create_parts()
  watch(
    () => [
      props.chat.messages.value.length,
      props.chat.messages.value.at(-1)?.text,
      props.chat.messages.value.at(-1)?.thinking
    ],
    () => {
      if (list.value) draw_parts(list.value)
      if (at_end.value) void to_end()
    },
    { flush: 'post' }
  )
  watch(win.range, () => list.value && draw_parts(list.value), {
    flush: 'post'
  })
  on_mounted(() => {
    draw_parts(list.value)
    void to_end()
  })

  const key_commands = inject('key-commands', null)
  key_commands?.register_handler('view::Chat_Latest', {
    handler: () => void to_end(),
    context: 'global'
  })
  key_commands?.register_handler('view::Toggle_Thinking', {
    handler: () => (thinking_open.value = !thinking_open.value),
    context: 'global'
  })
  /** Ctrl+End returns to the newest message, as in the TUI. */
  const on_latest_key = event => {
    if (at_end.value || !event.ctrlKey || event.key !== 'End') return
    event.preventDefault()
    void to_end()
  }
  on_mounted(() => window.addEventListener('keydown', on_latest_key))
  on_unmounted(() => {
    window.removeEventListener('keydown', on_latest_key)
    key_commands?.unregister_handler('view::Chat_Latest')
    key_commands?.unregister_handler('view::Toggle_Thinking')
  })

  const suggestions = computed(() =>
    matching_commands(props.chat.draft.value, props.chat.pi_commands?.value)
  )

  watch(
    () => props.chat.draft.value.startsWith('/'),
    typing => {
      if (typing) props.chat.load_pi_commands?.()
    }
  )

  const pick = command => {
    props.chat.draft.value = `/${command.name}${command.args ? ' ' : ''}`
    input.value?.focus()
  }

  /** Every Thinking block opens and closes together. */
  const start_command = () => {
    props.chat.draft.value = '/'
    input.value?.focus()
  }

  const choose = command => {
    pick(command)
    send()
  }

  const thinking_open = ref(false)
  const hiding = computed(
    () =>
      thinking_open.value &&
      props.chat.messages.value.some(message => message.thinking)
  )

  /** Where ↑ has reached in what this person sent; null is the unsent draft. */
  const recalled = ref(null)
  let unsent = ''
  const sent = () =>
    props.chat.messages.value
      .filter(message => message.sender === 'You')
      .map(message => message.text)

  /**
   * Step through earlier inputs, as in a shell. Only from the first or last
   * line, so arrows still move inside a multiline draft.
   * @param {KeyboardEvent} event
   * @param {-1 | 1} step
   */
  const recall = (event, step) => {
    const field = event.target
    const draft = props.chat.draft.value
    const edge =
      step < 0
        ? !draft.slice(0, field.selectionStart).includes('\n')
        : !draft.slice(field.selectionEnd).includes('\n')
    const inputs = sent()
    if (!edge || (recalled.value === null && step > 0) || !inputs.length) return
    event.preventDefault()
    if (recalled.value === null) unsent = draft
    const next = (recalled.value ?? inputs.length) + step
    if (next < 0) return
    recalled.value = next >= inputs.length ? null : next
    props.chat.draft.value =
      recalled.value === null ? unsent : inputs[recalled.value]
  }

  /** Shift or another modifier held with Enter: that Enter is a new line. */
  let line_break = false

  /**
   * A phone keyboard's return key may skip keydown or mark it composing, so
   * the line break it inserts is the send.
   * @param {InputEvent} event
   */
  const on_input = event => {
    if (
      event.inputType !== 'insertLineBreak' &&
      event.inputType !== 'insertParagraph'
    )
      return
    if (line_break) return (line_break = false)
    event.preventDefault()
    recalled.value = null
    send()
  }

  /**
   * The phone keyboard's check mark closes the keyboard with no new focus; a
   * written draft then sends.
   * @param {FocusEvent} event
   */
  const on_leave = event => {
    const draft = props.chat.draft.value.trim()
    if (!matchMedia('(pointer: coarse)').matches) return
    if (event.relatedTarget || !draft || draft.startsWith('/')) return
    recalled.value = null
    send()
  }

  const on_key = event => {
    line_break = false
    if (event.isComposing) return
    if (event.key === 'Tab' && !event.shiftKey && suggestions.value.length) {
      event.preventDefault()
      return pick(suggestions.value[0])
    }
    if (event.key === 'ArrowUp') return recall(event, -1)
    if (event.key === 'ArrowDown') return recall(event, 1)
    if (event.key !== 'Enter') return
    if (event.shiftKey && event.altKey) return send_continue(event)
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
      return (line_break = true)
    event.preventDefault()
    recalled.value = null
    send()
  }

  defineExpose({ focus: () => input.value?.focus(), to_end, input })
</script>

<template>
  <ol
    ref="list"
    data-chat
    aria-label="Conversation"
    aria-live="polite"
    :style="{
      '--rows-above': `${win.range.value.top}px`,
      '--rows-below': `${win.range.value.bottom}px`
    }"
    @scroll.passive="on_scroll">
    <li
      v-for="{ index, message, html, pasted } in drawn"
      :key="index"
      :data-index="index"
      itemscope
      itemtype="https://schema.org/Message">
      <meta itemprop="sender" :content="message.sender" />
      <details
        v-if="message.thinking !== undefined"
        data-thinking
        :data-active="
          chat.working.value && index === chat.messages.value.length - 1
            ? ''
            : undefined
        "
        :open="thinking_open"
        @toggle="thinking_open = $event.target.open">
        <summary>Thinking</summary>
        <p>{{ message.thinking }}</p>
      </details>
      <details v-if="pasted" data-pasted>
        <summary>{{ pasted }}</summary>
        <section itemprop="text" v-html="html" />
      </details>
      <section v-else itemprop="text" v-html="html" />
      <as-ago
        v-if="message.at && index === chat.messages.value.length - 1"
        :at="message.at" />
    </li>
  </ol>
  <form
    data-chat
    :aria-busy="chat.working.value ? 'true' : null"
    @submit.prevent="send">
    <nav v-if="far || hiding" aria-label="Chat controls">
      <button
        v-if="hiding"
        type="button"
        data-thinking-toggle
        aria-label="Hide thinking"
        title="Hide thinking · t"
        @mousedown.prevent
        @click="thinking_open = false">
        <icon name="collapse" />
      </button>
      <button
        v-if="far"
        type="button"
        data-latest
        aria-label="Jump to latest message"
        title="Jump to latest message · Ctrl+End"
        @mousedown.prevent
        @click="to_end()">
        ↓
      </button>
    </nav>
    <menu v-if="suggestions.length" aria-label="Commands">
      <li v-for="command in suggestions" :key="command.name">
        <button type="button" @mousedown.prevent @click="choose(command)">
          <kbd>/{{ command.name }}</kbd> {{ command.description }}
        </button>
      </li>
    </menu>
    <header v-if="$slots.place" aria-label="Where">
      <slot name="place" />
    </header>
    <div data-input>
      <working-border :active="chat.working.value" />
      <button
        v-if="!chat.draft.value"
        type="button"
        data-slash
        aria-label="Start a command"
        @mousedown.prevent
        @click="start_command">
        /
      </button>
      <textarea
        ref="input"
        v-model="chat.draft.value"
        name="message"
        rows="1"
        aria-label="Message"
        enterkeyhint="send"
        required
        @keydown="on_key"
        @beforeinput="on_input"
        @focusout="on_leave" />
    </div>
  </form>
</template>

<style lang="stylus">
  ol[data-chat] {
    margin: 0;
    padding: 0 base-line;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    &::before,
    &::after {
      content: '';
      flex-shrink: 0;
    }
    &::before {
      block-size: var(--rows-above, 0);
    }
    &::after {
      block-size: var(--rows-below, 0);
    }
    & > li {
      flex-shrink: 0;
      min-inline-size: 0;
      overflow-wrap: anywhere;
    }
    & > li:not([data-index='0']) {
      padding-block-start: base-line;
    }
    & > li[data-index='0'] {
      margin-block-start: auto;
    }
    & > li:has(> meta[itemprop='sender'][content='You']) > section[itemprop='text'] {
      color: var(--accent);
    }
    & pre {
      max-inline-size: 100%;
      overflow-x: auto;
      overflow-wrap: normal;
    }
    & a[itemprop='url'] > figure {
      margin: 0 0 base-line;
      padding: (base-line / 2) base-line;
      border: round(base-line * 0.1, 2) solid var(--muted-text);
      border-radius: (base-line / 2);
      & > figcaption {
        display: grid;
      }
      & span[itemprop='provider'] {
        color: var(--muted-text);
      }
    }
    & figure[itemprop='job'] {
      margin: 0 0 base-line;
      padding: (base-line / 2) base-line;
      border: round(base-line * 0.1, 2) solid var(--muted-text);
      border-radius: (base-line / 2);
      display: grid;
      & > span[itemprop='status'] {
        color: var(--muted-text);
      }
      & > p[itemprop='said'] {
        margin: 0;
      }
    }
    & pre.mermaid[aria-busy='true'],
    & pre.cardlink[aria-busy='true'],
    & pre.job[aria-busy='true'] {
      color: transparent;
      user-select: none;
      min-block-size: base-line * 4;
      border: round(base-line * 0.1, 2) dashed var(--muted-text);
      border-radius: (base-line / 2);
    }
    & pre.mermaid[data-processed] {
      background: none;
      & > svg {
        inline-size: auto;
        block-size: auto;
        max-inline-size: none;
      }
    }
    & > li > time[itemprop='dateCreated'] {
      display: block;
      font-size: smaller;
      color: var(--muted-text);
    }
    & > li > section[itemprop='text'] {
      display: grid;
      grid-template-columns: unquote(
        '[wide-start text-start] minmax(0, 50ch) [text-end] minmax(0, 1fr) [wide-end]'
      );
      & > * {
        grid-column: text;
      }
      & > pre,
      & > table {
        grid-column: wide;
      }
      & > :last-child {
        margin-bottom: 0;
      }
      & ul,
      & ol {
        margin: 0 0 base-line;
        padding-inline-start: base-line * 1.5;
        list-style-position: outside;
      }
      & ul {
        list-style-type: disc;
      }
      & ol {
        list-style-type: decimal;
      }
      & li {
        margin-block-end: (base-line / 4);
      }
    }
    & table {
      display: block;
      max-inline-size: 100%;
      overflow-x: auto;
      border-collapse: collapse;
      margin-block-end: base-line;
      & th,
      & td {
        overflow-wrap: normal;
        min-inline-size: 8ch;
        padding: (base-line / 4) (base-line / 2);
        border-block-end: round(base-line * 0.1, 2) solid var(--muted-text);
        text-align: start;
        vertical-align: top;
      }
    }
  }
  form[data-chat] {
    max-width: none;
    padding: base-line;
    position: relative;
    & > div > div.working-border {
      position: absolute;
      inset: 0;
      border-radius: base-line;
      padding: 2px;
      & > div {
        inset: auto;
        left: 0;
        top: 0;
        width: base-line * 6;
        height: base-line * 1.5;
        background: radial-gradient(closest-side, var(--accent) 40%, transparent);
        offset-path: inset(0 round base-line);
        offset-rotate: 0deg;
        transform: none;
        animation: none;
      }
      &[data-active] > div {
        animation: chat-edge-travel 2.5s linear infinite;
        @media (prefers-reduced-motion: reduce) {
          animation: none;
        }
      }
    }
    & > menu[aria-label='Commands'] {
      list-style: none;
      margin: 0 0 (base-line / 2);
      padding: 0;
      max-width: page-width;
      max-block-size: 40vh;
      overflow-y: auto;
      overscroll-behavior: contain;
      & button {
        display: block;
        inline-size: 100%;
        text-align: start;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        padding: (base-line / 4) (base-line / 2);
        color: var(--muted-text);
        background: none;
        border: 0;
        &:hover,
        &:focus-visible {
          color: var(--text);
        }
      }
      & kbd {
        font: inherit;
        color: var(--accent);
      }
    }
    & > nav[aria-label='Chat controls'] {
      position: absolute;
      inset-block-end: 100%;
      inset-inline-end: base-line;
      margin-block-end: (base-line / 2);
      display: flex;
      gap: (base-line / 2);
    }
    & > nav > button {
      display: grid;
      place-items: center;
      inline-size: base-line * 1.5;
      block-size: base-line * 1.5;
      padding: 0;
      border: round(base-line * 0.1, 2) solid var(--emphasis);
      border-radius: 50%;
      line-height: 1;
      color: var(--text);
      background: var(--surface);
      & > svg {
        inline-size: base-line * 0.75;
        block-size: base-line * 0.75;
        fill: currentColor;
      }
    }
    & > header[aria-label='Where'] {
      display: flex;
      align-items: baseline;
      gap: base-line;
      box-sizing: border-box;
      max-width: page-width;
      margin: 0 0 (base-line / 4);
      padding-inline: base-line;
      font-size: 0.85em;
      line-height: base-line;
      color: var(--muted-text);
      & > p {
        margin: 0;
        min-inline-size: 0;
        overflow-wrap: anywhere;
      }
      & > p[role='status'] {
        font-size: 0.9em;
        color: var(--accent);
        transition: opacity duration-reveal ease-reveal;
        &[data-hushed] {
          opacity: 0;
        }
      }
    }
    & > header > p[data-place] {
      margin-inline-start: auto;
      text-align: end;
      & > [data-level='warning'] {
        color: var(--warning);
      }
      & > [data-level='success'] {
        color: var(--accent);
      }
    }
    & > div[data-input] {
      position: relative;
      max-width: page-width;
    }
    & > div > button[data-slash] {
      position: absolute;
      z-index: 1;
      inset-block: 0;
      inset-inline-start: base-line * 0.25;
      margin-block: auto;
      inline-size: base-line * 1.5;
      block-size: base-line * 1.5;
      padding: 0;
      border: round(base-line * 0.1, 2) solid var(--emphasis);
      border-radius: 50%;
      font-size: 1.25rem;
      line-height: 1;
      color: var(--muted-text);
      background: none;
      &:hover,
      &:focus-visible {
        color: var(--accent);
      }
    }
    & > div > textarea {
      display: block;
      box-sizing: border-box;
      inline-size: 100%;
      max-width: page-width;
      line-height: base-line;
      padding: (base-line / 2) base-line;
      padding-inline-start: base-line * 2;
      border: round(base-line * 0.1, 2) solid var(--emphasis);
      border-radius: base-line;
      color: var(--text);
      caret-color: var(--text);
      resize: none;
      field-sizing: content;
      min-block-size: base-line * 2;
      max-block-size: 33dvh;
      overflow-y: auto;
      &:focus-visible {
        outline: none;
      }
    }

  }
  details[data-thinking] {
    interpolate-size: allow-keywords;
    color: var(--muted-text);
    border: round(base-line * 0.1, 2) solid transparent;
    border-radius: base-line;
    padding: 0;
    margin-block-end: 0;
    opacity: 0.5;
    transition: border-color duration-reveal ease-reveal, padding duration-reveal ease-reveal, margin duration-reveal ease-reveal, opacity duration-reveal ease-reveal;
    &:hover, &:focus-within {
      opacity: 1;
    }
    &::details-content {
      block-size: 0;
      opacity: 0;
      overflow: clip;
      transition: block-size duration-reveal ease-reveal, opacity duration-reveal ease-reveal, content-visibility duration-reveal allow-discrete;
    }
    &[open] {
      opacity: 1;
      border-color: var(--muted-text);
      padding: (base-line / 2) base-line;
      margin-block-end: base-line;
      &::details-content {
        block-size: auto;
        opacity: 1;
      }
    }
    & > summary {
      cursor: pointer;
      list-style: none;
      &::-webkit-details-marker {
        display: none;
      }
      &::before {
        content: '';
        display: inline-block;
        inline-size: 0.45em;
        block-size: 0.55em;
        vertical-align: 0.05em;
        background: currentColor;
        clip-path: polygon(0 0, 100% 50%, 0 100%);
        margin-inline-end: 0.4em;
        transition: rotate duration-reveal ease-reveal;
      }
    }
    &[open] > summary::before {
      rotate: 90deg;
    }
    &[data-active] > summary::before {
      animation: chat-thinking 1.2s ease-in-out infinite;
      @media (prefers-reduced-motion: reduce) {
        animation: none;
      }
    }
    & > p {
      margin: (base-line / 2) 0 0;
      white-space: pre-wrap;
    }
  }
</style>

<style>
  @keyframes chat-thinking {
    50% {
      opacity: 0.3;
      translate: 0.15em 0;
    }
  }
  @keyframes chat-edge-travel {
    from {
      offset-distance: 0%;
    }
    to {
      offset-distance: 100%;
    }
  }
</style>
