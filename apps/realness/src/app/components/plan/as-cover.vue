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
            :to="`/vault${plan.itemid}`"
            >{{ plan.title }}</router-link
          >
          <template v-else>{{ plan.title }}</template>
        </h3>
      </figcaption>
      <pre v-if="plan.diagram" class="mermaid">{{ plan.diagram }}</pre>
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
  import {
    inject,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref
  } from 'vue'

  const props = defineProps({
    plan: { type: Object, required: true },
    running: { type: Boolean, default: false }
  })

  const article = ref(null)
  /** @type {(path: string, element: Element) => () => void} */
  const seen = inject('plan_seen', () => () => {})
  let stop = () => {}
  on_mounted(() => {
    stop = seen(props.plan.path, article.value)
  })
  on_unmounted(() => stop())
</script>
