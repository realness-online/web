<template>
  <article
    ref="body"
    itemscope
    :itemtype="itemtype"
    :aria-label="label"
    @click="open_in_app">
    <section itemprop="articleBody" v-html="html" />
  </article>
</template>

<script setup>
  import {
    nextTick as next_tick,
    onMounted as on_mounted,
    ref,
    watch
  } from 'vue'
  import { useRouter as use_router } from 'vue-router'
  import { draw_diagrams, mark_diagrams } from '@/utils/diagrams'
  import '@/style/mermaid.css'
  import '#root/tools/publish/renderer/static/scripts/diagrams.css'

  const props = defineProps({
    html: { type: String, required: true },
    itemtype: { type: String, default: 'https://schema.org/TechArticle' },
    label: { type: String, default: 'Tool page' }
  })

  const body = ref(null)
  const router = use_router()

  /** A link to a vault item opens it in the app, without a page load. */
  const open_in_app = event => {
    const link = event.target.closest?.('a[href^="/vault/"]')
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    router.push(link.getAttribute('href'))
  }

  /** A page arrives with its diagram sources; draw them once it is in the document. */
  const draw = async () => {
    await next_tick()
    mark_diagrams(body.value)
    await draw_diagrams(body.value)
  }

  on_mounted(draw)
  watch(() => props.html, draw)
</script>
