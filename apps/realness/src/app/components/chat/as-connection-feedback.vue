<script setup>
  import {
    computed,
    onBeforeUnmount as on_before_unmount,
    ref,
    watch
  } from 'vue'
  import { startup_stages } from '#root/src/harness/startup.js'

  const props = defineProps({
    problem: { type: String, default: '' },
    progress: { type: Object, default: null },
    stages: { type: Array, default: () => [] }
  })
  const emit = defineEmits(['retry'])
  const MS_PER_SECOND = 1000
  const elapsed_of = event => {
    const reported = event?.elapsed_ms
    return Number.isFinite(reported) && reported >= 0 ? reported : 0
  }
  const stage_name = stage =>
    typeof stage === 'string' && Object.hasOwn(startup_stages, stage)
      ? startup_stages[stage]
      : 'Connecting...'
  const phase = computed(() =>
    props.progress?.source === 'terminal' ? 'starting' : 'connecting'
  )
  const label = computed(() => {
    const name = stage_name(props.progress?.stage)
    if (props.progress?.state === 'failed') return `${name} failed`
    return name
  })
  const now = ref(Date.now())
  const received_at = ref(Date.now())
  const trace_offset = ref(0)
  let last_elapsed = elapsed_of(props.progress)
  watch(
    () => props.progress,
    event => {
      const reported = elapsed_of(event)
      if (reported < last_elapsed) trace_offset.value += last_elapsed
      last_elapsed = reported
      received_at.value = Date.now()
      now.value = received_at.value
    }
  )
  const timer = setInterval(() => {
    now.value = Date.now()
  }, MS_PER_SECOND)
  on_before_unmount(() => clearInterval(timer))
  const seconds = computed(() => {
    const elapsed = elapsed_of(props.progress)
    const waiting = props.problem ? 0 : now.value - received_at.value
    return Math.floor((trace_offset.value + elapsed + waiting) / MS_PER_SECOND)
  })
  const stage_seconds = ms =>
    Math.floor((Number.isFinite(ms) && ms >= 0 ? ms : 0) / MS_PER_SECOND)
</script>

<template>
  <section
    aria-label="Connection status"
    :data-phase="phase"
    :aria-busy="!problem || undefined">
    <ol v-if="stages.length" class="log">
      <li v-for="(item, at) in stages" :key="`${at}-${item.stage}`">
        <span>{{ stage_name(item.stage) }}</span>
        <time :datetime="`PT${stage_seconds(item.ms)}S`"
          >{{ stage_seconds(item.ms) }} s</time
        >
      </li>
    </ol>
    <p v-if="problem" role="alert">{{ problem }}</p>
    <p
      v-else
      class="current"
      :role="progress?.state === 'failed' ? 'alert' : 'status'">
      {{ label }}
    </p>
    <time v-if="!problem || seconds" :datetime="`PT${seconds}S`"
      >{{ seconds }} s</time
    >
    <button v-if="problem" type="button" @click="emit('retry')">Retry</button>
  </section>
</template>

<style lang="stylus">
  section[aria-label='Connection status'] {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: (base-line / 2);
    min-block-size: 0;
    padding: (base-line * 1.5);
    text-align: start;
    font-family: ui-monospace, Menlo, monospace;
    background: var(--surface);
    & > time {
      color: var(--muted-text);
    }
    & > p {
      margin: 0;
      max-inline-size: none;
      &[role='alert'] {
        color: var(--warning);
      }
    }
    .log {
      list-style: none;
      margin: 0;
      padding: 0;
      li {
        display: flex;
        gap: base-line;
        color: var(--muted-text);
      }
    }
    &[data-phase='connecting'] .current::after {
      content: '...';
      display: inline-block;
      vertical-align: bottom;
      inline-size: 1.5ch;
      overflow: hidden;
      animation: connection-dots 1.2s steps(3, end) infinite;
    }
    &[data-phase='starting'] .current::after {
      content: '';
      display: inline-block;
      vertical-align: bottom;
      inline-size: 1ch;
      block-size: 1em;
      margin-inline-start: 0.4ch;
      background: currentColor;
      animation: connection-caret 1s steps(2, start) infinite;
    }
  }
  @keyframes connection-dots {
    from {
      inline-size: 0;
    }
    to {
      inline-size: 1.5ch;
    }
  }
  @keyframes connection-caret {
    to {
      visibility: hidden;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    section[aria-label='Connection status'] .current::after {
      animation: none;
    }
  }
</style>
