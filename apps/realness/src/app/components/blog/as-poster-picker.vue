<script setup>
  import icon from '@/components/icon'
  import AsFigure from '@/components/posters/as-figure'
  import AsDays from '@/components/as-days'
  import { onMounted as mounted, ref } from 'vue'
  import { use_posters } from '@/use/poster'
  import { feed_slot_itemid } from '@/utils/itemid'

  defineEmits(['pick', 'close'])

  const { for_person, posters } = use_posters()
  const loading = ref(true)

  const me = () => window.localStorage?.me ?? null

  mounted(async () => {
    const id = me()
    if (!id) {
      loading.value = false
      return
    }
    await for_person({ id })
    loading.value = false
  })
</script>

<template>
  <aside aria-label="Your posters">
    <header>
      <h2>Your posters</h2>
      <button type="button" @click="$emit('close')">Close</button>
    </header>
    <p v-if="loading" role="status" aria-label="Loading posters">
      <icon name="working" />
    </p>
    <p v-else-if="!posters.length" role="status">No posters yet</p>
    <as-days v-else v-slot="{ day }" :posters="posters">
      <button
        v-for="item in day"
        :key="feed_slot_itemid(item)"
        type="button"
        @click="$emit('pick', feed_slot_itemid(item))">
        <as-figure :itemid="feed_slot_itemid(item)" />
      </button>
    </as-days>
  </aside>
</template>

<style lang="stylus">
  aside[aria-label='Your posters'] {
    position: fixed;
    inset-block: 0;
    inset-inline-end: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--base-line);
    inline-size: min(22rem, 100dvw);
    padding: var(--base-line);
    overflow: hidden;
    background: var(--surface);
    color: var(--text);
    border-inline-start: 1px solid var(--muted-text);

    > header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--base-line);

      h2 {
        margin: 0;
        font-size: 1rem;
      }
    }

    > section[data-days] {
      flex: 1;
      min-block-size: 0;
      overflow-y: auto;
    }

    button {
      inline-size: 100%;
      padding: 0;
      border: 1px solid transparent;
      background: none;
      cursor: pointer;

      &:hover,
      &:focus-visible {
        border-color: var(--accent);
      }
    }
  }
</style>
