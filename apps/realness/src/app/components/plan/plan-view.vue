<script setup>
  import { nextTick as next_tick, ref } from 'vue'
  const props = defineProps({ view: { type: String, default: 'work' } })
  const emit = defineEmits(['choose'])
  const options = ['dashboard', 'work', 'story']
  const slider = ref(null)
  const href = value => {
    if (value === 'dashboard') return '/vault?dashboard'
    return value === 'story' ? '/vault?story' : '/vault?work'
  }
  const on_key = event => {
    if (event.defaultPrevented) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    let by = 0
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') by = 1
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') by = -1
    if (!by) return
    event.preventDefault()
    const next =
      options[
        (options.indexOf(props.view) + by + options.length) % options.length
      ]
    emit('choose', next)
    next_tick(() => {
      slider.value?.querySelector(`[data-view="${next}"]`)?.focus()
    })
  }
</script>

<template>
  <fieldset
    ref="slider"
    aria-label="Plan view"
    :data-view="view"
    @keydown="on_key">
    <a
      v-for="option in options"
      :key="option"
      :href="href(option)"
      :data-view="option"
      :aria-current="view === option ? 'page' : undefined"
      @click.prevent="emit('choose', option)">
      {{ option[0].toUpperCase() + option.slice(1) }}
    </a>
  </fieldset>
</template>

<style lang="stylus">
  fieldset[aria-label='Plan view'] {
    --thumb: 1;
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0;
    margin: 0;
    padding: 0;
    border: none;
    font-size: 0.75rem;
    line-height: 1.2;
    inline-size: 14rem;
    flex: none;

    &[data-view='dashboard'] {
      --thumb: 0;
    }

    &[data-view='work'] {
      --thumb: 1;
    }

    &[data-view='story'] {
      --thumb: 2;
    }

    &::before {
      content: '';
      position: absolute;
      z-index: 2;
      inset-block-start: 0;
      inset-inline-start: calc(16.6667% + var(--thumb) * 33.3333%);
      inline-size: 12px;
      block-size: 12px;
      border: 2px solid var(--surface);
      border-radius: 50%;
      background: var(--text);
      box-sizing: border-box;
      translate: -50% 0;
      transition: inset-inline-start var(--duration-quick, 0.15s)
        var(--ease-settle, ease-out);
      @media (prefers-reduced-motion: reduce) {
        transition-duration: 0.01ms;
      }
    }

    &::after {
      content: '';
      position: absolute;
      inset-block-start: 5px;
      inset-inline: 16.6667%;
      block-size: 2px;
      border-radius: 1px;
      background: unquote('color-mix(in oklab, currentColor 30%, transparent)');
    }

    a {
      position: relative;
      display: flex;
      justify-content: center;
      align-items: center;
      padding: 16px 0 12px;
      color: inherit;
      text-decoration: none;
      opacity: 0.55;
      transition: opacity var(--duration-quick, 0.15s) ease;

      &::before {
        content: '';
        position: absolute;
        inset-block-start: 4px;
        inset-inline-start: 50%;
        inline-size: 4px;
        block-size: 4px;
        border-radius: 50%;
        background: currentColor;
        translate: -50% 0;
      }

      &[aria-current] {
        opacity: 1;
      }

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -3px;
        border-radius: 4px;
      }
    }
  }
</style>
