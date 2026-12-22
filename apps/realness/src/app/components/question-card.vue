<template>
  <article
    itemscope
    itemtype="https://schema.org/ItemList"
    data-kind="waiting"
    :aria-label="title"
    ref="card"
    tabindex="-1"
    @keydown="key">
    <header>
      <h2>{{ title }}</h2>
      <small aria-live="polite">{{ left(queue.length) }}</small>
    </header>
    <meter
      min="0"
      :max="total"
      :value="answered"
      :aria-label="`${answered} of ${total} answered`" />
    <p v-if="!queue.length && !waiting" role="status">{{ empty }}</p>
    <section
      v-else-if="current"
      :key="itemKey(current)"
      itemprop="itemListElement">
      <slot name="item" :item="current" />
      <h4>{{ question }}</h4>
      <menu v-if="!confirming" :aria-label="question">
        <li v-for="(choice, at) in choices" :key="choice.value">
          <button
            type="button"
            :data-guess="choice.guess ? '' : undefined"
            :aria-keyshortcuts="at < KEYS ? String(at + 1) : undefined"
            @click="choose(choice.value)">
            <strong>{{ choice.label }}</strong>
            <small v-if="choice.note">{{ choice.note }}</small>
            <kbd v-if="at < KEYS">{{ at + 1 }}</kbd>
          </button>
        </li>
      </menu>
      <div v-else class="confirm" role="alert">
        <p>{{ confirming.message }}</p>
        <menu>
          <li>
            <button type="button" @click="take_confirmed">
              <strong>{{ confirming.label }}</strong>
            </button>
          </li>
          <li>
            <button type="button" @click="confirming = null">Cancel</button>
          </li>
        </menu>
      </div>
      <slot name="more" :item="current" :choose="choose" />
      <footer>
        <button type="button" @click="emit('discuss', current)">Discuss</button>
        <button
          type="button"
          aria-keyshortcuts="L"
          :disabled="queue.length < 2"
          @click="later">
          Later <kbd>L</kbd>
        </button>
      </footer>
    </section>
    <p v-if="waiting" role="status">
      {{ done(waiting.value, waiting.item) }}
      <button v-if="revert" type="button" aria-keyshortcuts="U" @click="undo">
        Undo
      </button>
    </p>
    <p v-else-if="note" role="alert">{{ note }}</p>
  </article>
</template>

<script setup>
  import {
    computed,
    onBeforeUnmount as on_before_unmount,
    onMounted as on_mounted,
    ref,
    watch
  } from 'vue'

  const KEYS = 4
  const UNDO_MS = 5000

  const props = defineProps({
    title: { type: String, required: true },
    question: { type: String, required: true },
    items: { type: Array, required: true },
    itemKey: { type: Function, required: true },
    answers: { type: Function, required: true },
    send: { type: Function, required: true },
    revert: { type: Function, default: null },
    confirm: { type: Function, default: null },
    done: { type: Function, required: true },
    left: { type: Function, required: true },
    empty: { type: String, required: true }
  })
  const emit = defineEmits(['answered', 'reverted'])

  const queue = ref([...props.items])
  const total = ref(props.items.length)
  const answered = ref(0)
  const waiting = ref(null)
  const note = ref('')
  const confirming = ref(null)
  let timer = null

  watch(
    () => props.items,
    items => {
      queue.value = [...items]
      total.value = items.length
      answered.value = 0
      confirming.value = null
    }
  )

  const current = computed(() => queue.value[0])
  const choices = computed(() =>
    current.value ? props.answers(current.value) : []
  )

  const answer = async (item, value) => {
    note.value = ''
    try {
      await props.send(item, value)
    } catch (error) {
      note.value = error?.message || 'That answer did not save.'
      return
    }
    queue.value = queue.value.filter(other => other !== item)
    answered.value += 1
    waiting.value = { item, value }
    clearTimeout(timer)
    timer = setTimeout(() => {
      waiting.value = null
    }, UNDO_MS)
    emit('answered', item, value)
  }

  const choose = async value => {
    const item = current.value
    if (!item || confirming.value) return
    const prompt = props.confirm?.(item, value)
    if (prompt) {
      confirming.value = { value, ...prompt }
      return
    }
    await answer(item, value)
  }

  const take_confirmed = async () => {
    const pending = confirming.value
    const item = current.value
    confirming.value = null
    if (!pending || !item) return
    await answer(item, pending.value)
  }

  const undo = async () => {
    const pending = waiting.value
    if (!pending) return
    clearTimeout(timer)
    waiting.value = null
    try {
      if (props.revert) await props.revert(pending.item, pending.value)
    } catch (error) {
      waiting.value = pending
      note.value = error?.message || 'Undo did not finish.'
      return
    }
    queue.value = [pending.item, ...queue.value]
    answered.value -= 1
    emit('reverted', pending.item, pending.value)
  }

  const later = () => {
    if (queue.value.length < 2 || confirming.value) return
    note.value = ''
    queue.value = [...queue.value.slice(1), queue.value[0]]
  }

  const key = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.target.closest?.('input, textarea, select, [contenteditable]'))
      return
    if (confirming.value) {
      if (event.key === 'Escape') {
        event.preventDefault()
        confirming.value = null
      }
      return
    }
    const pick = Number(event.key)
    if (pick >= 1 && pick <= KEYS && choices.value[pick - 1]) {
      event.preventDefault()
      choose(choices.value[pick - 1].value)
    } else if (event.key.toLowerCase() === 'l') {
      event.preventDefault()
      later()
    } else if (
      event.key.toLowerCase() === 'u' &&
      waiting.value &&
      props.revert
    ) {
      event.preventDefault()
      undo()
    }
  }

  const card = ref(null)

  /** With nothing focused, the first card on the page that asks takes the keys. */
  const loose_key = event => {
    if (
      event.target !== document.body &&
      event.target !== document.documentElement
    )
      return
    if (
      [...document.querySelectorAll('article[data-kind]')].find(article =>
        article.querySelector('menu')
      ) !== card.value
    )
      return
    key(event)
  }

  on_mounted(() => {
    addEventListener('pagehide', leave)
    addEventListener('keydown', loose_key)
  })
  on_before_unmount(() => {
    removeEventListener('pagehide', leave)
    removeEventListener('keydown', loose_key)
  })
  const leave = () => {
    clearTimeout(timer)
  }
</script>

<style lang="stylus">
  article[data-kind='waiting'] {
    display: flex;
    flex-direction: column;
    gap: calc(var(--base-line) / 2);
    overflow: hidden;

    &:focus-visible {
      outline: 2px solid var(--heat);
    }

    &:not(:hover, :focus-within) kbd {
      visibility: hidden;
    }

    > p[role='status'], > p[role='alert'] {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: calc(var(--base-line) / 2);
      margin: 0;
      color: var(--muted-text);
      font-size: 0.85rem;

      button {
        min-block-size: 44px;
      }
    }

    > meter {
      inline-size: 100%;
      block-size: 6px;
    }

    kbd {
      color: var(--muted-text);
      font-size: 0.75rem;
    }

    > section {
      display: flex;
      flex-direction: column;
      gap: calc(var(--base-line) / 3);

      h4 {
        margin: calc(var(--base-line) / 2) 0 0;
        font-size: 0.85rem;
        color: var(--muted-text);
      }

      menu {
        display: flex;
        flex-direction: column;
        gap: calc(var(--base-line) / 3);
        margin: calc(var(--base-line) / 3) 0 0;
        padding: 0;
        list-style: none;

        button {
          display: grid;
          grid-template-columns: 1fr auto;
          align-items: center;
          column-gap: calc(var(--base-line) / 2);
          inline-size: 100%;
          min-block-size: 44px;
          padding: calc(var(--base-line) / 3) calc(var(--base-line) * 0.75);
          border-radius: calc(var(--base-line) / 3);
          color: var(--text);
          font-size: 0.9rem;
          text-align: start;
          text-transform: none;

          strong {
            color: var(--text);
            font-size: 1rem;
          }

          small {
            grid-column: 1;
            color: var(--muted-text);
            font-size: 0.8rem;
          }

          kbd {
            grid-column: 2;
            grid-row: 1;
          }
        }

        button:not([data-guess]) {
          border-color: transparent;
          background: none;
        }

        button[data-guess] {
          border: 2px solid var(--heat);
          background: unquote('color-mix(in oklab, var(--heat) 22%, var(--surface))');
        }
      }

      .confirm {
        display: grid;
        gap: calc(var(--base-line) / 2);

        p {
          margin: 0;
          font-size: 0.85rem;
        }

        menu li:first-child button {
          border: 2px solid var(--heat);
          background: unquote('color-mix(in oklab, var(--heat) 22%, var(--surface))');
        }
      }

      footer {
        display: flex;
        align-items: center;
        gap: calc(var(--base-line) / 2);

        button {
          min-block-size: 44px;
          padding: 0;
          border: none;
          background: none;
          color: var(--accent);
          font-size: 0.8rem;
          text-transform: none;

          kbd {
            padding-block: 0;
            line-height: 1.2;
          }
        }
      }
    }
  }
</style>
