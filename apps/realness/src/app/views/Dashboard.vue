<template>
  <p v-if="error" role="status">{{ error }}</p>
  <p v-else-if="loading" role="status" aria-label="Loading">
    <icon name="working" />
  </p>
  <PageArticle
    v-else
    :html="html"
    itemtype="https://schema.org/WebPage"
    label="Dashboard" />
</template>

<script setup>
  import icon from '@/components/icon'
  import PageArticle from '@/components/page/as-article.vue'
  import { onMounted as on_mounted, ref } from 'vue'
  import { current_user } from '@/utils/serverless'
  import { read_note } from '@/utils/vault-items'

  const PAGE_PATH = 'Areas/Realness/pages/dashboard.html'

  const html = ref('')
  const error = ref('')
  const loading = ref(true)

  on_mounted(async () => {
    const token = (await current_user.value?.getIdToken()) ?? null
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
    html.value =
      page.querySelector('section[itemprop="articleBody"]')?.innerHTML.trim() ??
      ''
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

    > article {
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
