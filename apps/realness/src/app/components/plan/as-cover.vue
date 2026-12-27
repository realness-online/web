<template>
  <article
    ref="article"
    tabindex="-1"
    :data-area="plan.area"
    itemscope
    itemtype="http://schema.org/BlogPosting">
    <figure>
      <figcaption>
        <h3 itemprop="headline">
          <router-link
            v-if="plan.itemid"
            itemprop="url"
            :to="`/vault${plan.itemid}`"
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
    <span v-if="plan.topic" itemprop="genre">{{ plan.topic }}</span>
    <data v-if="plan.ongoing" value="ongoing">Ongoing</data>
    <span
      v-if="running"
      role="img"
      aria-label="Actor running"
      title="Actor running">
      <icon name="play" />
    </span>
    <dl aria-label="Nodes">
      <div>
        <dt>Open</dt>
        <dd>{{ plan.nodes.open }}</dd>
      </div>
      <div v-if="plan.nodes.done">
        <dt>Done</dt>
        <dd>{{ plan.nodes.done }}</dd>
      </div>
      <div v-for="id in plan.nodes.blocked" :key="id">
        <dt>Blocked</dt>
        <dd>{{ id }}</dd>
      </div>
    </dl>
    <nav v-if="plan.actor" :aria-label="`${plan.title} on its actor`">
      <a :href="`/?actor=${plan.actor}&chat`">Chat</a>
      <a :href="`/terminal?actor=${plan.actor}`">Terminal</a>
    </nav>
    <nav v-if="nested?.length" aria-label="Nested plans">
      <a
        v-for="inner in nested"
        :key="inner.path"
        :href="`/vault${inner.itemid}`"
        >{{ inner.title }}</a
      >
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
    story: { type: Boolean, default: false },
    nested: { type: Array, default: () => [] }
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
  nav[aria-label='Nested plans'] {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--base-line) * 0.35) var(--base-line);
    margin-block-start: calc(var(--base-line) * 0.5);
    font-size: 0.75rem;

    a {
      color: var(--accent);
      text-decoration: none;

      &:hover {
        color: var(--emphasis);
      }
    }
  }

  section[itemprop='abstract'] img {
    display: block;
    max-inline-size: 12rem;
    max-block-size: 9rem;
    inline-size: auto;
    block-size: auto;
  }

  section[itemprop='abstract'] figure:only-of-type img {
    max-inline-size: 100%;
    max-block-size: none;
    inline-size: 100%;
  }
</style>
