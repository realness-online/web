<script setup>
  import SiteNav from '@/components/site-nav'
  import AsWorkspace from '@/components/chat/as-workspace.vue'
  import { use_home_view } from '@/use/home-view'
  import { onMounted as mounted, onUnmounted as unmounted, watch } from 'vue'
  const { shows } = use_home_view()
  const mark_hidden = () =>
    document.documentElement.toggleAttribute(
      'data-thoughts-hidden',
      !shows.value.thoughts
    )
  mounted(mark_hidden)
  watch(() => shows.value.thoughts, mark_hidden)
  unmounted(() =>
    document.documentElement.removeAttribute('data-thoughts-hidden')
  )
</script>

<template>
  <section
    aria-label="Current page"
    tabindex="-1"
    :inert="!shows.thoughts || undefined">
    <site-nav />
    <router-view />
  </section>
  <as-workspace />
</template>

<style lang="stylus">
  section[aria-label='Current page'] {
    inline-size: 100%;
    min-inline-size: 0;
    container-type: inline-size;
    &:focus-visible {
      outline: none;
    }
    @media (min-width: display-begins) {
      &:not(:has(section#thoughts)):has(~ aside#chat-panel[data-open]:not([data-alone])) {
        padding-inline-start: page-width;
      }
      :root[data-chat-beside] & {
        &:has(section#thoughts) > nav {
          padding-inline-start: page-width + base-line;
        }
      }
    }
  }
  :root[data-thoughts-hidden] {
    overflow: hidden;
    & footer[data-footer-visible] {
      visibility: hidden;
    }
  }
</style>
