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
      <ClippingCard />
      <div v-html="html" />
    </section>
  </article>
</template>

<script setup>
  import icon from '@/components/icon'
  import ClippingCard from '@/components/clipping-card.vue'
  import { onMounted as on_mounted, ref } from 'vue'
  import { useRouter as use_router } from 'vue-router'
  import { settled_token } from '@/utils/settled-user'
  import { read_note } from '@/utils/vault-items'

  const PAGE_PATH = 'Areas/Realness/pages/dashboard.html'

  const html = ref('')
  const error = ref('')
  const loading = ref(true)
  const router = use_router()

  /** A link to a vault item opens it in the app, without a page load. */
  const open_in_app = event => {
    const link = event.target.closest?.('a[href^="/vault/"]')
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    router.push(link.getAttribute('href'))
  }

  on_mounted(async () => {
    const token = await settled_token()
    const response = await fetch(
      `/v1/vault/note?path=${encodeURIComponent(PAGE_PATH)}`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} }
    )
    loading.value = false
    if (!response.ok) {
      error.value = 'Your dashboard could not load.'
      return
    }
    const { text } = read_note(await response.text()) ?? { text: '' }
    const page = new DOMParser().parseFromString(text, 'text/html')
    const body = page.querySelector('section[itemprop="articleBody"]')
    body?.querySelector('article[data-kind="waiting"]')?.remove()
    html.value = body?.innerHTML.trim() ?? ''
    if (!html.value) error.value = 'Your dashboard could not load.'
  })
</script>

<style lang="stylus">
  article[aria-label='Dashboard'] > section {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr));
    gap: var(--base-line);
    max-inline-size: 80rem;
    margin-inline: auto;
    padding: calc(var(--base-line) * 2) var(--base-line);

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
