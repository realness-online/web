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
    @answered="on_answered">
    <template #item="{ item }">
      <section
        class="gate"
        itemprop="itemListElement"
        itemscope
        itemtype="/Gate"
        :itemid="`/gates/${item.id}`">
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
  import { computed, onMounted as on_mounted, ref } from 'vue'

  const loaded = ref(false)
  const queue = ref([])

  const shown = computed(() => loaded.value && queue.value.length > 0)
  const left = n =>
    n === 0
      ? 'done'
      : `${n} gate${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} you`
  const answers = () => [{ value: 'approve', label: 'Approve', guess: true }]

  const load = async () => {
    const response = await fetch('/local/gates', { cache: 'no-store' })
    if (!response.ok) return
    const page = new DOMParser().parseFromString(
      await response.text(),
      'text/html'
    )
    queue.value = [...page.querySelectorAll('article[data-file]')].map(
      article => ({
        file: article.getAttribute('data-file'),
        id: article.getAttribute('data-id'),
        plan:
          article.querySelector('[itemprop="name"]')?.textContent.trim() ?? '',
        goal:
          article
            .querySelector('[itemprop="description"]')
            ?.textContent.trim() ?? '',
        done_when:
          article.querySelector('[itemprop="text"]')?.textContent.trim() ?? '',
        itemid: article.getAttribute('data-itemid') ?? '',
        description:
          article.querySelector('[itemprop="about"]')?.textContent.trim() ?? '',
        before: (article.getAttribute('data-before') ?? '')
          .split(' | ')
          .filter(Boolean),
        after: (article.getAttribute('data-after') ?? '')
          .split(' | ')
          .filter(Boolean)
      })
    )
    loaded.value = true
  }

  const post = async (url, gate) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ file: gate.file, id: gate.id })
    })
    if (!response.ok)
      throw new Error((await response.text()) || 'That gate did not save.')
  }

  const approve = (gate, value) => post('/local/gates/answer', gate)
  const undo = (gate, value) => post('/local/gates/undo', gate)
  const on_answered = () => {}

  on_mounted(load)
</script>
