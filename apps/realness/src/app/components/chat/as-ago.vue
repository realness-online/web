<script setup>
  import { as_ago } from '@/utils/date'
  import {
    computed,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref
  } from 'vue'

  const props = defineProps({
    at: { type: Number, required: true }
  })

  const MINUTE = 60_000
  const now = ref(Date.now())
  let ticking = 0
  on_mounted(() => {
    ticking = setInterval(() => (now.value = Date.now()), MINUTE)
  })
  on_unmounted(() => clearInterval(ticking))

  const datetime = computed(() => new Date(props.at).toISOString())
</script>

<template>
  <time itemprop="dateCreated" :datetime="datetime">
    {{ as_ago(at, now) }}
  </time>
</template>
