<template>
  <article
    ref="article"
    :data-area="plan.area"
    itemscope
    itemtype="http://schema.org/BlogPosting">
    <figure>
      <figcaption>
        <h3 itemprop="headline">
          <router-link
            v-if="plan.itemid"
            itemprop="url"
            :to="`/vault${plan.itemid}${story ? '?view=story' : ''}`"
            >{{ plan.title }}</router-link
          >
          <template v-else>{{ plan.title }}</template>
        </h3>
      </figcaption>
      <section
        v-if="story && plan.story"
        itemprop="abstract"
        v-html="story_html" />
      <pre v-else-if="plan.diagram" class="mermaid">{{ plan.diagram }}</pre>
    </figure>
    <span v-if="plan.area" itemprop="genre">{{ plan.area }}</span>
    <span
      v-if="running"
      role="img"
      aria-label="Actor running"
      title="Actor running">
      <icon name="play" />
    </span>
    <dl aria-label="Nodes">
      <dt>Open</dt>
      <dd>{{ plan.nodes.open }}</dd>
      <template v-if="plan.nodes.done">
        <dt>Done</dt>
        <dd>{{ plan.nodes.done }}</dd>
      </template>
      <template v-for="id in plan.nodes.blocked" :key="id">
        <dt>Blocked</dt>
        <dd>{{ id }}</dd>
      </template>
    </dl>
    <nav v-if="plan.actor" :aria-label="`${plan.title} on its actor`">
      <a :href="`/?actor=${plan.actor}&chat`">Chat</a>
      <a :href="`/terminal?actor=${plan.actor}`">Terminal</a>
    </nav>
  </article>
</template>

<script setup>
  import icon from '@/components/icon'
  import { markdown_html } from '@/utils/markdown'
  import { settled_token } from '@/utils/settled-user'
  import { with_attachments } from '@/utils/vault-attachments'
  import {
    inject,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref,
    watch
  } from 'vue'

  const props = defineProps({
    plan: { type: Object, required: true },
    running: { type: Boolean, default: false },
    story: { type: Boolean, default: false }
  })

  const article = ref(null)
  /** @type {(path: string, element: Element) => () => void} */
  const seen = inject('plan_seen', () => () => {})
  const story_html = ref('')
  /** @type {string[]} */
  let image_urls = []
  const show_story = async () => {
    if (!props.story || !props.plan.story) return
    const html = markdown_html(props.plan.story)
    story_html.value = html
    if (!props.plan.itemid || !html.includes('<img')) return
    const shown = await with_attachments(
      html,
      props.plan.itemid,
      await settled_token()
    )
    image_urls.forEach(url => URL.revokeObjectURL(url))
    image_urls = shown.urls
    story_html.value = shown.html
  }
  watch(() => [props.story, props.plan.story], show_story, {
    immediate: true
  })

  let stop = () => {}
  on_mounted(() => {
    stop = seen(props.plan.path, article.value)
  })
  on_unmounted(() => {
    stop()
    image_urls.forEach(url => URL.revokeObjectURL(url))
  })
</script>

<style lang="stylus">
  section[itemprop='abstract'] img {
    display: block;
    max-inline-size: 12rem;
    max-block-size: 9rem;
    inline-size: auto;
    block-size: auto;
  }
</style>
