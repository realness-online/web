<template>
  <question-card
    v-if="shown"
    title="Sync conflicts"
    question="What should happen to it?"
    :items="queue"
    :item-key="conflict_key"
    :answers="answers"
    :send="resolve"
    :confirm="confirm"
    :done="choice => done_text(choice)"
    :left="left"
    empty="No sync conflicts."
    @answered="on_answered"
    @discuss="on_discuss">
    <template #item="{ item }">
      <section itemprop="itemListElement" itemscope itemtype="/SyncConflict">
        <header>
          <h3 :title="item.file">{{ describe_file(item.file).name }}</h3>
          <time :datetime="item.found">{{ when(item.found) }}</time>
        </header>
        <p>{{ advise(item).situation }}</p>
        <details
          v-if="Number(item.mine_only) || Number(item.theirs_only)"
          @toggle="look(item, $event)">
          <summary>See the lines that differ</summary>
          <template v-if="previews[conflict_key(item)]">
            <template
              v-for="[side, label] in [
                ['mine', 'Only on the Mac'],
                ['theirs', 'Only in the cloud']
              ]"
              :key="side">
              <h5 v-if="previews[conflict_key(item)][side].length">
                {{ label }}
              </h5>
              <ul>
                <li
                  v-for="(line, i) in previews[conflict_key(item)][side].slice(
                    0,
                    20
                  )"
                  :key="i">
                  {{ line }}
                </li>
              </ul>
            </template>
          </template>
          <p v-else>Loading...</p>
        </details>
      </section>
    </template>
  </question-card>
</template>

<script setup>
  import QuestionCard from '@/components/question-card.vue'
  import { only_lines } from '#root/lib/only-lines.js'
  import { settled_token } from '@/utils/settled-user'
  import { discuss_item } from '@/utils/chat-discuss'
  import { use_home_view } from '@/use/home-view'
  import { computed, onMounted as on_mounted, reactive, ref } from 'vue'
  import {
    advise,
    announce_source,
    conflict_texts,
    describe_file,
    done_text,
    load_conflicts,
    resolve_conflict
  } from '@/utils/waiting'

  const loaded = ref(false)
  const queue = ref([])
  /** @type {Record<string, { mine: string, theirs: string }>} */
  const previews = reactive({})
  const resolved = ref(0)

  const shown = computed(() => loaded.value && queue.value.length > 0)
  const conflict_key = conflict =>
    `${conflict.file}\n${conflict.copy}\n${conflict.found}`
  const when = at =>
    new Date(at).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })
  const left = n =>
    n === 0
      ? 'done'
      : `${n} sync conflict${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} you`

  const answers = conflict =>
    advise(conflict).choices.map((option, at) => ({
      value: option.choice,
      label: option.label,
      note: option.loses ? `Loses ${option.loses}` : '',
      guess: at === 0
    }))

  const confirm = (conflict, choice) => {
    const option = advise(conflict).choices.find(
      found => found.choice === choice
    )
    if (!option?.loses) return null
    return {
      message: `${describe_file(conflict.file).name}: this loses ${option.loses}.`,
      label: `${option.label}, lose ${option.loses}`
    }
  }

  const resolve = async (conflict, choice) => {
    const taken = await resolve_conflict(
      await settled_token(),
      choice,
      conflict
    )
    if (!taken) throw new Error('That could not be saved. Try again.')
  }

  const load = async () => {
    const list = await load_conflicts(await settled_token())
    queue.value = [...list].sort((a, b) =>
      String(b.found).localeCompare(String(a.found))
    )
    loaded.value = true
    announce_source('conflict', queue.value.length)
  }

  const look = async (conflict, event) => {
    const key = conflict_key(conflict)
    if (!event.target.open || previews[key]) return
    const texts = await conflict_texts(await settled_token(), conflict)
    previews[key] = only_lines(texts.mine, texts.theirs)
  }

  const on_answered = () => {
    resolved.value += 1
    announce_source('conflict', queue.value.length - resolved.value)
  }

  const on_discuss = conflict => {
    discuss_item(describe_file(conflict.file).name)
    const { shows, toggle_chat } = use_home_view()
    if (!shows.value.chat) toggle_chat()
  }

  on_mounted(load)
</script>

<style lang="stylus">
  article[aria-label='Sync conflicts'] {
    [itemprop='itemListElement'] {
      display: grid;
      gap: calc(var(--base-line) / 3);

      > header {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: calc(var(--base-line) / 2);

        h3 {
          margin: 0;
        }

        time {
          flex: none;
          color: var(--muted-text);
          font-size: 0.8rem;
          white-space: nowrap;
        }
      }

      > p {
        margin: 0;
        color: var(--muted-text);
        font-size: 0.9rem;
      }
    }

    details {
      font-size: smaller;

      summary {
        color: var(--muted-text);
      }

      h5 {
        margin: calc(var(--base-line) / 4) 0 0;
        font-size: inherit;
      }

      ul {
        margin: calc(var(--base-line) / 4) 0 0;
        padding-inline-start: var(--base-line);
      }
    }
  }
</style>
