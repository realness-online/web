<template>
  <question-card
    v-if="changes.length"
    title="Actor work to bring in"
    question="Admit this actor's work?"
    :items="groups"
    :item-key="group => group.key"
    :answers="answers"
    :send="send"
    :done="actor_done"
    :left="left"
    empty="No actor work waiting."
    @answered="on_answered"
    @discuss="on_discuss">
    <template #item="{ item: group }">
      <header>
        <h3>{{ group.name }}</h3>
        <p>
          An actor changed
          {{ count_files(group.files) }},
          <time :datetime="group.latest">{{ when(group.latest) }}</time>
        </p>
      </header>
      <ul>
        <li>
          {{ group.summary.added }} new, {{ group.summary.changed }} changed
        </li>
        <li>
          Mostly
          <template
            v-for="([name, count], i) in group.summary.kinds.slice(0, 3)"
            :key="name">
            {{ i ? ', ' : '' }}<code>{{ name }}</code> ({{ count }})
          </template>
        </li>
        <li v-for="[reason, count] in group.summary.reasons" :key="reason">
          {{ count }} wait: {{ reason }}
        </li>
      </ul>
    </template>
    <template #more="{ item: group }">
      <details>
        <summary>See the files</summary>
        <details
          v-for="change in group.changes"
          :key="change.path + change.at"
          @toggle="look(change, $event)">
          <summary>
            <code>{{ change.path }}</code>
            <time :datetime="change.at">{{ when(change.at) }}</time>
          </summary>
          <pre v-if="shown[change.held]">{{ shown[change.held] }}</pre>
        </details>
      </details>
    </template>
  </question-card>
</template>

<script setup>
  import QuestionCard from '@/components/question-card.vue'
  import { discuss_item } from '@/utils/chat-discuss'
  import { use_home_view } from '@/use/home-view'
  import { computed, onMounted as mounted, reactive, ref } from 'vue'
  import { settled_token } from '@/utils/settled-user'
  import {
    announce_source,
    decide,
    group_waiting,
    held_text,
    load_waiting
  } from '@/utils/waiting'

  /** @type {import('vue').Ref<Record<string, string>[]>} */
  const changes = ref([])
  /** @type {Record<string, string>} */
  const shown = reactive({})

  const groups = computed(() => group_waiting(changes.value))
  const count_files = count => `${count} ${count === 1 ? 'file' : 'files'}`
  const answers = group => [
    {
      value: 'approve',
      label: `Admit ${count_files(group.files)}`,
      guess: true
    },
    { value: 'reject', label: "Keep your vault's copy" }
  ]
  const actor_done = value =>
    value === 'approve' ? 'Admitted' : "Kept your vault's copy"
  const left = n =>
    n === 0
      ? 'done'
      : `${n} actor change${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} you`

  const when = at =>
    new Date(at).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })

  const load = async () => {
    const token = await settled_token()
    changes.value = await load_waiting(token, localStorage.me)
    announce_source('actor', changes.value.length)
  }

  const look = async (change, event) => {
    if (!event.target.open || shown[change.held]) return
    shown[change.held] = await held_text(await settled_token(), change)
  }

  const send = async (group, chosen) => {
    const token = await settled_token()
    let missed = 0
    for (const change of group.changes)
      // eslint-disable-next-line no-await-in-loop -- oldest first, so the newest write stays
      if (!(await decide(token, chosen, change))) missed++
    if (missed) throw new Error(`${missed} could not be saved. Try again.`)
  }

  /** @type {Set<string>} */
  const answered = new Set()
  const unanswered = () =>
    changes.value.filter(change => !answered.has(change.held)).length

  const on_discuss = group => {
    discuss_item(group.name)
    const { shows, toggle_chat } = use_home_view()
    if (!shows.value.chat) toggle_chat()
  }

  const on_answered = group => {
    for (const change of group.changes) answered.add(change.held)
    announce_source('actor', unanswered())
  }

  mounted(load)
  defineExpose({ load })
</script>

<style lang="stylus">
  article[aria-label='Actor work to bring in'] {
    [itemprop='itemListElement'] {
      display: grid;
      gap: calc(var(--base-line) / 3);

      > header {
        h3 {
          margin: 0;
        }

        p {
          margin: 0;
          color: var(--muted-text);
          font-size: smaller;
        }
      }

      > ul {
        display: grid;
        gap: calc(var(--base-line) * 0.25);
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: smaller;
      }
    }

    details {
      font-size: smaller;

      pre {
        max-block-size: 30rem;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      summary {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: var(--base-line);
        color: var(--muted-text);

        code {
          overflow-wrap: anywhere;
          color: var(--contrast);
        }
      }

      details {
        margin-inline-start: var(--base-line);
      }
    }
  }
</style>
