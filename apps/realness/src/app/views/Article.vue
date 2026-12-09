<template>
  <AsBlogHeader />
  <p v-if="message" role="status">{{ message }}</p>
  <div v-else-if="html" ref="body" v-html="html" />
</template>

<script setup>
  import {
    nextTick as next_tick,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref
  } from 'vue'
  import AsBlogHeader from '@/blog/as-blog-header.vue'
  import { apply_blog_style, clear_blog_style } from '@/blog/blog-style'
  import { useRoute as use_route } from 'vue-router'
  import { settled_token } from '@/utils/settled-user'
  import { load_article } from '@/blog/vault-blog'
  import { attach_plates } from '#root/tools/publish/renderer/static/scripts/plates.js'
  import { draw_diagrams, mark_diagrams } from '@/utils/diagrams'
  import '@/style/mermaid.css'
  import '#root/tools/publish/renderer/static/scripts/diagrams.css'

  const route = use_route()
  const message = ref('Loading')
  const html = ref('')
  /** Stops the plate listeners when the article unmounts. */
  let detach_plates = () => {}
  /** @type {import('vue').Ref<HTMLElement | null>} */
  const body = ref(null)

  on_mounted(apply_blog_style)
  on_unmounted(clear_blog_style)
  on_unmounted(() => detach_plates())

  on_mounted(async () => {
    const token = await settled_token()
    const slug = decodeURIComponent(String(route.params.slug ?? ''))
    const loaded = await load_article(slug, token).catch(() => undefined)
    if (loaded === undefined) message.value = 'Your article could not load.'
    else if (loaded === null) message.value = 'That article is not here.'
    else {
      message.value = ''
      html.value = loaded
      await next_tick()
      mark_diagrams(body.value)
      await draw_diagrams(body.value)
      detach_plates()
      if (body.value) detach_plates = attach_plates(body.value)
    }
  })
</script>
