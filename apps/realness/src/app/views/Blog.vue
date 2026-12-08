<template>
  <article itemscope itemtype="https://schema.org/Blog" aria-label="Blog">
    <AsBlogHeader />
    <p v-if="error" role="status">{{ error }}</p>
    <p v-else-if="loading" role="status" aria-label="Loading">
      <icon name="working" />
    </p>
    <section
      v-else-if="html"
      itemprop="blogPost"
      v-html="html"
      @click="on_index_click" />
    <p v-else role="status">No articles yet.</p>
    <AsPosterPicker v-if="picking" @pick="on_pick" @close="picking = false" />
  </article>
</template>

<script setup>
  import icon from '@/components/icon'
  import {
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref
  } from 'vue'
  import AsBlogHeader from '@/blog/as-blog-header.vue'
  import AsPosterPicker from '@/components/blog/as-poster-picker.vue'
  import { apply_blog_style, clear_blog_style } from '@/blog/blog-style'
  import { settled_token } from '@/utils/settled-user'
  import { article_note, load_blog } from '@/blog/vault-blog'
  import { use_poster_on_article } from '@/blog/pick-poster'

  const html = ref('')
  const picking = ref(false)
  const error = ref('')
  const loading = ref(true)

  const article_id = ref('')

  const on_index_click = event => {
    if (!event.target.closest('button.pick-poster')) return
    article_id.value =
      event.target.closest('article[itemid]')?.getAttribute('itemid') ?? ''
    picking.value = true
  }

  const show_blog = async () => {
    const loaded = await load_blog(await settled_token()).catch(() => null)
    loading.value = false
    if (loaded === null) error.value = 'Your articles could not load.'
    else html.value = loaded
  }

  const on_pick = async poster_id => {
    const token = await settled_token()
    const note = await article_note(article_id.value, token)
    if (!note) {
      error.value = 'That article could not be found.'
      return
    }
    await use_poster_on_article({
      me: localStorage.me,
      poster_id,
      path: note.path,
      text: note.text
    })
    picking.value = false
    await show_blog()
  }

  on_mounted(apply_blog_style)
  on_unmounted(clear_blog_style)

  on_mounted(show_blog)
</script>

<style lang="stylus">
  main[data-blog] nav[itemtype$='/SiteNavigationElement'] {
    inline-size: 100vw;
    margin-inline: calc(50% - 50vw);
  }

  main[data-blog] figure:has(> figcaption > button.pick-poster) {
    position: relative;

    > figcaption {
      position: static;
    }

    button.pick-poster {
      position: absolute;
      inset-block-start: var(--base-line);
      inset-inline-end: var(--base-line);
      z-index: 1;
    }
  }

  article[itemtype$='/Blog'] {
    > p[role='status'] {
      padding-block: calc(var(--base-line) * 3);
      text-align: center;
    }
  }
</style>
