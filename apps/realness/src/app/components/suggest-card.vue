<template>
  <question-card
    v-if="shown"
    title="Suggested links"
    question="Link these plans?"
    :items="queue"
    :itemKey="pair => `${pair.a}\n${pair.b}`"
    :answers="answers"
    :send="send"
    :done="value => (value === 'link' ? 'Linked' : 'Skipped')"
    :left="left"
    empty="No more suggestions.">
    <template #item="{ item }">
      <section itemprop="itemListElement" itemscope itemtype="/Suggestion">
        <h3>
          <a :href="`/vault${item.a}`" itemprop="name">{{ item.a_title }}</a>
          and
          <a :href="`/vault${item.b}`" itemprop="name">{{ item.b_title }}</a>
        </h3>
        <p itemprop="description">{{ reason(item) }}</p>
      </section>
    </template>
  </question-card>
</template>

<script setup>
  import QuestionCard from '@/components/question-card.vue'
  import { settled_token } from '@/utils/settled-user'
  import { read_items } from '#root/lib/items.js'
  import { computed, onMounted as on_mounted, ref } from 'vue'

  const loaded = ref(false)
  const queue = ref([])

  const shown = computed(() => loaded.value && queue.value.length > 0)
  const left = n => (n === 0 ? 'done' : `${n} suggestion${n === 1 ? '' : 's'}`)
  const answers = () => [
    { value: 'link', label: 'Link', guess: true },
    { value: 'skip', label: 'Skip' }
  ]

  /** "23 sessions together", plus the notes both plans name. */
  const reason = pair => {
    const sessions = Number(pair.sessions)
    const parts = sessions
      ? [`${sessions} session${sessions === 1 ? '' : 's'} together`]
      : []
    const notes = pair.notes ? pair.notes.split('\n') : []
    if (notes.length) parts.push(`both name ${notes.join(', ')}`)
    return parts.join('; ')
  }

  const auth = async () => {
    const token = await settled_token()
    return token ? { authorization: `Bearer ${token}` } : {}
  }

  const load = async () => {
    const response = await fetch('/v1/vault/suggestions', {
      cache: 'no-store',
      headers: await auth()
    })
    if (!response.ok) return
    queue.value = read_items(await response.text(), 'suggestion')
    loaded.value = true
  }

  const send = async (pair, value) => {
    const response = await fetch(`/v1/vault/suggestions/${value}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await auth()) },
      body: JSON.stringify({ a: pair.a, b: pair.b })
    })
    if (!response.ok) throw new Error('That did not save.')
  }

  on_mounted(load)
</script>
