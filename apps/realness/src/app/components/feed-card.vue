<template>
  <article
    v-if="groups.length"
    itemscope
    itemtype="https://schema.org/ItemList"
    data-kind="feed"
    :aria-label="title">
    <header>
      <h2 itemprop="name">{{ title }}</h2>
    </header>
    <details
      v-for="group in groups"
      :key="group.name"
      itemprop="itemListElement"
      itemscope
      itemtype="https://schema.org/ItemList">
      <summary>
        <strong itemprop="name">{{ group.name }}</strong>
        <small>{{ about(group) }}</small>
      </summary>
      <ul>
        <li
          v-for="note in group.notes"
          :key="note.itemid"
          itemprop="itemListElement"
          itemscope
          itemtype="https://schema.org/CreativeWork"
          :itemid="note.itemid">
          <a :href="`/vault${note.itemid}`" itemprop="url">
            <img
              v-if="note.image"
              :src="note.image"
              alt=""
              loading="lazy"
              itemprop="image" />
            <strong itemprop="name">{{ note.title }}</strong>
            <small>
              <time
                v-if="note.saved"
                :datetime="note.saved"
                itemprop="dateCreated">
                {{ saved(note.saved) }}
              </time>
              <span v-if="note.host" itemprop="provider">{{ note.host }}</span>
            </small>
            <p v-if="note.description" itemprop="description">
              {{ note.description }}
            </p>
          </a>
        </li>
      </ul>
    </details>
  </article>
</template>

<script setup>
  import { computed, onMounted as on_mounted, ref } from 'vue'
  import { load_feeds } from '@/utils/feeds'

  const props = defineProps({
    feed: { type: String, required: true },
    title: { type: String, required: true }
  })

  const groups = ref([])
  const quiet = computed(() => props.feed === 'quiet')

  /** "57 notes", or for a quiet topic, when it was last saved. */
  const about = group =>
    quiet.value
      ? `${group.count} notes, last ${new Date(group.last).getFullYear()}`
      : `${group.count} note${group.count === 1 ? '' : 's'}`

  /** A note's saved date, short, or the raw text if it is not a date. */
  const saved = ts => {
    const date = new Date(ts)
    return Number.isNaN(date.getTime())
      ? ts
      : date.toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        })
  }

  on_mounted(async () => {
    groups.value = (await load_feeds())[props.feed] ?? []
  })
</script>

<style lang="stylus">
  article[data-kind='feed'] {
    details {
      padding-block: calc(var(--base-line) / 4);
      border-block-end: 1px solid var(--muted-text);

      summary {
        display: flex;
        justify-content: space-between;
        gap: var(--base-line);
        min-block-size: 44px;
        align-items: center;
        cursor: pointer;
      }

      ul {
        padding-inline-start: 0;
        list-style: none;
        margin-block: 0;
        padding-block-end: calc(var(--base-line) / 2);
      }

      li {
        border-block-start: 1px solid unquote('color-mix(in srgb, var(--muted-text) 35%, transparent)');

        a {
          display: grid;
          gap: calc(var(--base-line) / 6) calc(var(--base-line) / 2);
          padding-block: calc(var(--base-line) / 2);
          color: var(--text);
          text-decoration: none;

          strong {
            font-weight: 400;
            line-height: 1.3;
          }

          small {
            display: flex;
            flex-wrap: wrap;
            gap: calc(var(--base-line) / 4) calc(var(--base-line) / 2);
            color: var(--muted-text);
            font-size: 0.75rem;
          }

          p {
            margin: 0;
            color: var(--muted-text);
            font-size: 0.8rem;
            line-height: 1.4;
          }

          &:has(> img) {
            grid-template-columns: 5.5rem minmax(0, 1fr);

            > img {
              grid-column: 1;
              grid-row: 1 / span 3;
              inline-size: 100%;
              block-size: 100%;
              min-block-size: 3.5rem;
              max-block-size: 5.5rem;
              object-fit: cover;
              border-radius: calc(var(--base-line) / 4);
            }

            > :not(img) {
              grid-column: 2;
            }
          }

          &:hover strong,
          &:focus-visible strong {
            color: var(--accent);
          }
        }
      }
    }
  }
</style>
