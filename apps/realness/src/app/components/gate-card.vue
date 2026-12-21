<template>
  <question-card
    v-if="shown"
    title="Gates to decide"
    question="Approve this gate?"
    :items="queue"
    :itemKey="gate => `${gate.file}#${gate.id}`"
    :answers="answers"
    :send="approve"
    :revert="undo"
    :done="(_value, gate) => `Approved ${gate.plan} ${gate.id}`"
    :left="left"
    empty="No gates waiting."
    @answered="on_answered"
    @discuss="on_discuss">
    <template #item="{ item }">
      <section
        class="gate"
        itemprop="itemListElement"
        itemscope
        itemtype="/Gate"
        :itemid="item.address">
        <h3>
          <a v-if="item.itemid" :href="`/vault${item.itemid}`" itemprop="name">
            {{ item.plan }}
          </a>
          <span v-else itemprop="name">{{ item.plan }}</span>
          <small>· {{ item.id }}</small>
        </h3>
        <p v-if="item.description" itemprop="about">{{ item.description }}</p>
        <p v-if="item.goal" itemprop="description">{{ item.goal }}</p>
        <p v-if="item.done_when" itemprop="text">
          <strong>Done when:</strong> {{ item.done_when }}
        </p>
        <p v-if="item.after.length" class="steps">
          <strong>Then:</strong> {{ item.after.join(', ') }}
        </p>
      </section>
    </template>
  </question-card>
</template>

<style lang="stylus">
  article[aria-label='Dashboard'] > section > article[aria-label='Gates to decide'] {
    .gate > p[itemprop='about'] {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
  }
</style>

<script setup>
  import QuestionCard from '@/components/question-card.vue'
  import { settled_token } from '@/utils/settled-user'
  import { discuss_item } from '@/utils/chat-discuss'
  import { use_home_view } from '@/use/home-view'
  import { read_items } from '#root/lib/items.js'
  import { computed, onMounted as on_mounted, ref } from 'vue'

  const loaded = ref(false)
  const queue = ref([])

  const shown = computed(() => loaded.value && queue.value.length > 0)
  const left = n =>
    n === 0
      ? 'done'
      : `${n} gate${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} you`
  const answers = () => [{ value: 'approve', label: 'Approve', guess: true }]

  const auth = async () => {
    const token = await settled_token()
    return token ? { authorization: `Bearer ${token}` } : {}
  }

  const load = async () => {
    const response = await fetch('/v1/gates', {
      cache: 'no-store',
      headers: await auth()
    })
    if (!response.ok) return
    const list = gate => (gate ?? '').split(' | ').filter(Boolean)
    queue.value = read_items(await response.text(), 'Gate').map(gate => {
      const itemid = gate.plan?.replace(/^\/vault/, '') ?? ''
      return {
        file: gate.file,
        id: gate.alternateName,
        plan: gate.name,
        goal: gate.description ?? '',
        done_when: gate.text ?? '',
        itemid,
        address: `${itemid || gate.file}#${gate.alternateName}`,
        description: gate.about ?? '',
        before: list(gate.before),
        after: list(gate.after)
      }
    })
    loaded.value = true
  }

  const post = async (url, gate) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await auth()) },
      body: JSON.stringify({ file: gate.file, id: gate.id })
    })
    if (!response.ok)
      throw new Error((await response.text()) || 'That gate did not save.')
  }

  const approve = (gate, value) => post('/v1/gates/answer', gate)
  const undo = (gate, value) => post('/v1/gates/undo', gate)
  const on_answered = () => {}

  const on_discuss = gate => {
    const link = gate.itemid
      ? new URL(`/vault${gate.itemid}`, location.origin).href
      : ''
    discuss_item(`${gate.plan} · ${gate.id}`, link)
    const { shows, toggle_chat } = use_home_view()
    if (!shows.value.chat) toggle_chat()
  }

  on_mounted(load)
</script>
