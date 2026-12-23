<template>
  <p v-if="error" role="status">{{ error }}</p>
  <p v-else-if="loading" role="status" aria-label="Loading">
    <icon name="working" />
  </p>
  <article
    v-else
    itemscope
    itemtype="https://schema.org/WebPage"
    aria-label="Dashboard"
    @click="open_in_app">
    <section itemprop="articleBody">
      <Waiting />
      <GateCard />
      <ClippingCard />
      <ConflictCard />
      <SuggestCard />
      <FeedCard feed="source" title="More from these sites" />
      <FeedCard feed="topic" title="Topics" />
      <FeedCard feed="quiet" title="Gone quiet" />
      <div v-html="html" />
    </section>
  </article>
</template>

<script setup>
  import icon from '@/components/icon'
  import ClippingCard from '@/components/clipping-card.vue'
  import ConflictCard from '@/components/conflict-card.vue'
  import GateCard from '@/components/gate-card.vue'
  import SuggestCard from '@/components/suggest-card.vue'
  import FeedCard from '@/components/feed-card.vue'
  import Waiting from '@/components/plan/as-waiting.vue'
  import { onMounted as on_mounted, ref, watch } from 'vue'
  import { useRouter as use_router } from 'vue-router'
  import { settled_token } from '@/utils/settled-user'
  import { discuss_item, recall_item } from '@/utils/chat-discuss'
  import { use_home_view } from '@/use/home-view'

  const props = defineProps({
    reload: { type: Number, default: 0 }
  })

  const html = ref('')
  const error = ref('')
  const loading = ref(true)
  const router = use_router()

  /** A link to a vault item opens it in the app, without a page load. */
  const open_in_app = event => {
    const ask = event.target.closest?.('[data-action="discuss"]')
    if (ask) return discuss_card(ask.closest('article'))
    const recall = event.target.closest?.('[data-action="recall"]')
    if (recall) return discuss_card(recall.closest('article'), recall_item)
    const link = event.target.closest?.('a[href^="/vault/"]')
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    router.push(link.getAttribute('href'))
  }

  /** Chat opens with the card's title and link, ready for a question. */
  const discuss_card = (card, draft = discuss_item) => {
    const itemid = card.getAttribute('itemid')
    draft(
      card.querySelector('[itemprop="name"]').textContent.trim(),
      itemid ? new URL(`/vault${itemid}`, location.origin).href : ''
    )
    const { shows, toggle_chat } = use_home_view()
    if (!shows.value.chat) toggle_chat()
  }

  const show = text => {
    const page = new DOMParser().parseFromString(text, 'text/html')
    const body = page.querySelector('section[itemprop="articleBody"]')
    body?.querySelector('article[data-kind="waiting"]')?.remove()
    for (const card of body?.querySelectorAll('article') ?? [])
      card.setAttribute('tabindex', '-1')
    html.value = body?.innerHTML.trim() ?? ''
    return Boolean(html.value)
  }

  const load = async () => {
    try {
      const token = await settled_token()
      const response = await fetch('/v1/dashboard', {
        cache: 'no-store',
        headers: token ? { authorization: `Bearer ${token}` } : {}
      })
      loading.value = false
      if (response.ok && show(await response.text())) return
    } catch {}
    loading.value = false
    error.value = 'Your dashboard could not load.'
  }

  on_mounted(load)
  watch(() => props.reload, load)
</script>

<style lang="stylus">
  article[aria-label='Dashboard'] > section {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr));
    gap: var(--base-line);
    padding: calc(var(--base-line) * 2) var(--base-line);

    article > footer {
      gap: var(--base-line);
    }

    button[data-action='discuss'], button[data-action='recall'] {
      min-block-size: 44px;
      padding: 0;
      border: none;
      background: none;
      color: var(--accent);
      font-size: 0.8rem;
      text-transform: none;
      cursor: pointer;
    }

    @media (min-width: grid-begins) {
      grid-template-columns: unquote('repeat(auto-fill, minmax(max(18rem, calc((100% - 3 * var(--base-line)) / 4)), 1fr))');

      :root[data-chat-open] & {
        grid-template-columns: unquote('repeat(auto-fill, minmax(max(18rem, calc((100% - 2 * var(--base-line)) / 3)), 1fr))');
      }
    }

    > div {
      display: contents;
    }

    > article, > div > article {
      --heat: var(--muted-text);
      padding: var(--base-line);
      border: 1px solid unquote('color-mix(in oklab, var(--heat) 40%, transparent)');
      border-inline-start: 4px solid var(--heat);
      border-radius: calc(var(--base-line) / 3);
      background: unquote('color-mix(in oklab, var(--heat) 6%, var(--surface))');

      &[data-heat='hot'] {
        --heat: var(--accent);
      }

      &[data-heat='warm'] {
        --heat: var(--working);
      }

      &[data-heat='quiet'] {
        opacity: 0.7;
      }

      &[data-kind='waiting'] {
        --heat: var(--working);
      }

      &[data-kind='finished'] {
        --heat: var(--accent);
        display: flex;
        flex-direction: column;
        block-size: 20rem;
        overflow: hidden;

        @media (min-width: grid-begins) {
          block-size: 0;
          min-block-size: unquote('max(100%, 20rem)');
        }

        > header {
          flex: none;
        }

        > ul {
          flex: 1;
          min-block-size: 0;
          overflow-y: auto;
          scroll-snap-type: y proximity;
          mask-image: linear-gradient(to bottom, black calc(100% - 1.5rem), transparent);
        }

        > ul li {
          scroll-snap-align: start;
        }

        > ul li {
          display: flex;
          align-items: baseline;
          gap: calc(var(--base-line) * 0.6);
          padding-block: calc(var(--base-line) * 0.35);
          border-block-end: 1px solid unquote('color-mix(in oklab, var(--muted-text) 20%, transparent)');

          &:last-child {
            border-block-end: 0;
          }

          &::before {
            content: '';
            flex: none;
            inline-size: 6px;
            block-size: 6px;
            border-radius: 50%;
            background: var(--heat);
            transform: translateY(-1px);
          }

          time {
            flex: none;
            color: var(--muted-text);
            font-size: 0.8rem;
            font-variant-numeric: tabular-nums;
          }

          a {
            font-weight: 500;
          }
        }
      }

      &[data-kind] {
        > header small {
          color: var(--muted-text);
          font-size: 0.85rem;
          white-space: nowrap;
        }

        > ul {
          margin: calc(var(--base-line) / 2) 0 0;
          padding: 0;
          list-style: none;
        }

        > ul li {
          margin-block-end: calc(var(--base-line) / 4);
        }

        > ul time,
        > ul small,
        > p small {
          color: var(--muted-text);
          font-size: 0.85rem;
        }

        > p {
          margin: calc(var(--base-line) / 4) 0 0;
        }
      }

      > header {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: var(--base-line);

        h2 {
          margin: 0;
          font-size: 1.1rem;
        }

        time {
          color: var(--heat);
          white-space: nowrap;
          font-size: 0.85rem;
        }
      }

      > figure {
        display: flex;
        justify-content: space-between;
        align-items: end;
        gap: var(--base-line);
        margin: calc(var(--base-line) / 2) 0;

        > div {
          display: flex;
          flex-direction: column;
          gap: calc(var(--base-line) / 4);
        }

        small {
          color: var(--muted-text);
          font-size: 0.75rem;
          line-height: 1.2;
        }

        ol {
          display: flex;
          flex-wrap: wrap;
          gap: 4px;
          margin: 0;
          padding: 0;
          list-style: none;

          li {
            inline-size: 10px;
            block-size: 10px;
            border-radius: 50%;
            border: 1.5px solid var(--muted-text);

            &[data-done] {
              background: var(--heat);
              border-color: var(--heat);
            }

            &[data-next] {
              border-color: var(--emphasis);
              box-shadow: 0 0 0 3px unquote('color-mix(in oklab, var(--emphasis) 30%, transparent)');
            }
          }
        }

        svg {
          inline-size: 5.5rem;
          block-size: 1.25rem;
          flex: none;
          fill: var(--heat);

          rect[data-empty] {
            fill: var(--muted-text);
            opacity: 0.4;
          }
        }
      }

      > p[itemprop='nextItem'] {
        margin: 0;

        strong {
          color: var(--emphasis);
          margin-inline-end: 0.3em;
        }
      }

      > section {
        margin-block-start: calc(var(--base-line) * 0.75);
        padding-block-start: calc(var(--base-line) / 2);
        border-block-start: 1px solid unquote('color-mix(in oklab, var(--muted-text) 40%, transparent)');

        h3 {
          margin: 0 0 calc(var(--base-line) / 4);
          font-size: 0.85rem;
          color: var(--muted-text);
        }

        ul {
          margin: 0;
          padding: 0;
          list-style: none;
        }

        li {
          margin-block-end: calc(var(--base-line) / 4);
        }

        li > a + a,
        small {
          color: var(--muted-text);
          font-size: 0.85rem;
          margin-inline-start: 0.4em;
        }
      }
    }
  }
</style>
