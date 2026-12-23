<template>
  <template v-if="!note_wanted">
    <Planning />
  </template>
  <iframe v-else-if="framed" :srcdoc="framed" title="Note" />
  <template v-else>
    <header aria-label="Vault"></header>
    <p v-if="error" role="status">{{ error }}</p>
    <p v-else-if="loading" role="status" aria-label="Loading">
      <icon name="working" />
    </p>
    <NoteArticle
      v-else-if="html"
      :html="html"
      :headline="headline"
      :related="related"
      :links="links"
      :archived="archived" />
    <footer v-if="html" aria-label="Note file">
      <code>{{ note_path }}</code>
    </footer>
  </template>
</template>

<script setup>
  import icon from '@/components/icon'
  import {
    computed,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref,
    watch
  } from 'vue'
  import { useRoute as use_route } from 'vue-router'
  import NoteArticle from '@/components/note/as-article.vue'
  import Planning from '@/views/Planning.vue'
  import { settled_token } from '@/utils/settled-user'
  import { read_note } from '@/utils/vault-items'
  import { highlight_code, markdown_html } from '@/utils/markdown'
  import { with_attachments } from '@/utils/vault-attachments'
  import { vault_file_path } from '@/utils/poster-plan'
  import { opens_on_story, plan_story } from '@/utils/plan-story'
  import { watch_vault } from '@/utils/vault-events'
  import '@/style/mermaid.css'
  import '#root/tools/publish/renderer/static/scripts/diagrams.css'

  const NOT_FOUND = 404
  const html = ref('')
  const framed = ref('')
  const related = ref([])
  const links = ref({})
  const note_path = ref('')
  const headline = ref('')
  const archived = ref(false)
  const error = ref('')
  const loading = ref(false)
  /** @type {string[]} */
  let image_urls = []

  const route = use_route()
  const itemid = computed(() =>
    route.params.itemid ? `/${route.params.itemid}` : ''
  )
  const note_wanted = computed(() => itemid.value !== '')

  const load = async ({ fresh = true } = {}) => {
    const { value } = itemid
    if (fresh) {
      html.value = ''
      framed.value = ''
      related.value = []
      archived.value = false
      headline.value = ''
    }
    error.value = ''
    if (!value) return
    loading.value = fresh
    try {
      const token = await settled_token()
      const response = await fetch(
        `/v1/vault/item?itemid=${encodeURIComponent(value)}`,
        {
          headers: token ? { authorization: `Bearer ${token}` } : {}
        }
      )
      if (response.status === NOT_FOUND) {
        error.value = 'That note is not here.'
        return
      }
      if (!response.ok) {
        error.value = 'The note could not load.'
        return
      }
      const note = read_note(await response.text())
      if (!note) {
        error.value = 'The note could not load.'
        return
      }
      note_path.value = note.path
      archived.value = /(^|\/)Archive\//.test(note.path)
      if (note.layout && note.layout !== 'app') {
        const { framed_note } = await import('@/utils/note-layout')
        framed.value = String(await framed_note(note))
        return
      }
      framed.value = ''
      const story = plan_story(note.text)
      const on_story = story !== null && opens_on_story(route.query.view)
      const shown = await with_attachments(
        await highlight_code(markdown_html(on_story ? story : note.text)),
        value,
        token,
        vault_file_path(`/${String(value).split('/')[1] ?? ''}`, note.path)
      )
      image_urls.forEach(url => URL.revokeObjectURL(url))
      image_urls = shown.urls
      html.value = shown.html
      headline.value = /^\s*#\s/.test(note.text) ? '' : note.title
      related.value = note.related
      links.value = note.links
    } finally {
      loading.value = false
    }
  }

  const token_for = settled_token

  watch(itemid, load)
  watch(
    () => route.query.view,
    () => load({ fresh: false })
  )

  let stop_watching = () => {}

  on_mounted(async () => {
    load()
    stop_watching = await watch_vault(
      changed => {
        if (note_path.value && changed.endsWith(`/${note_path.value}`))
          load({ fresh: false })
      },
      token_for,
      { wake: () => load({ fresh: false }) }
    )
  })
  on_unmounted(() => {
    image_urls.forEach(url => URL.revokeObjectURL(url))
    stop_watching()
  })
</script>

<style lang="stylus">
  iframe[title='Note'] {
    position: fixed;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    border: 0;
  }

  header[aria-label='Vault'] {
    position: sticky;
    inset-block-start: 0;
    z-index: 10;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    max-inline-size: 72rem;
    margin-inline: auto;
    padding: calc(var(--base-line) * 0.5) var(--base-line);
    background: var(--surface);

    ~ p[role='status'] {
      padding-block: calc(var(--base-line) * 3);
      text-align: center;
      &[aria-label='Loading'] {
        display: grid;
        max-inline-size: none;
        place-items: center;
        min-block-size: 60vh;
      }
    }
  }

  footer[aria-label='Note file'] {
    max-inline-size: 72rem;
    margin-inline: auto;
    padding: var(--base-line);

    > code {
      user-select: text;
      -webkit-user-select: text;
      overflow-wrap: anywhere;
    }
  }

  article[itemtype$='/Article'][aria-label='Note'] {
    max-inline-size: 72rem;
    margin-inline: auto;
    padding-inline: var(--base-line);

    > h1[itemprop='headline'] {
      margin: 0;
      padding-block-start: calc(var(--base-line) * 2);
      line-height: 1.2;
    }

    > section {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 65ch) minmax(0, 1fr);
      padding-block: calc(var(--base-line) * 3);
      line-height: 1.6;
      user-select: text;
      -webkit-user-select: text;

      > * {
        grid-column: 2;
      }

      > :is(pre, figure) {
        grid-column: 1 / -1;
      }

      > table {
        grid-column: 2 / -1;
        inline-size: fit-content;
        min-inline-size: unquote('min(65ch, 100%)');
        max-inline-size: 100%;
        margin-block: var(--base-line);
        border-collapse: collapse;
        text-align: start;

        th,
        td {
          padding: calc(var(--base-line) / 3) calc(var(--base-line) / 2);
          border-block-end: 1px solid var(--muted-text);
          text-align: start;
          vertical-align: baseline;
          overflow-wrap: break-word;

          code {
            overflow-wrap: break-word;
          }
        }

        th:first-child,
        td:first-child {
          padding-inline-start: 0;
        }

        th:last-child,
        td:last-child {
          padding-inline-end: 0;
        }

        th {
          font-size: 0.875em;
          font-weight: 400;
          color: var(--muted-text);
        }

        td:first-child {
          font-family: 'Monaco', 'Menlo', monospace;
          font-size: 0.875em;
        }

        tbody tr:last-child td {
          border-block-end: 0;
        }

        del {
          text-decoration: none;
        }

        @media (max-width: pad-begins) {
          &,
          tbody,
          tr,
          td {
            display: block;
            min-inline-size: 0;
          }

          thead {
            display: none;
          }

          tr {
            padding-block: calc(var(--base-line) / 2);
            border-block-end: 1px solid var(--muted-text);
          }

          td {
            padding: 0;
            border: 0;

            &:not(:first-child)[data-label]::before {
              content: attr(data-label) ': ';
              color: var(--muted-text);
            }

            &:empty {
              display: none;
            }
          }
        }
      }

      p {
        max-width: none;
      }

      img {
        max-width: 100%;
        height: auto;
      }

      tr:has(del) {
        opacity: 0.45;
      }

      tr:has(td:first-child strong):has(td:nth-child(4)) td {
        background: unquote(
          'color-mix(in srgb, var(--accent) 14%, var(--surface))'
        );
        color: unquote(
          'color-mix(in srgb, var(--accent) 55%, var(--text))'
        );

        &:first-child {
          box-shadow: inset 2px 0 var(--accent);
        }

        strong {
          color: inherit;
        }
      }
    }

    &[data-archived] tr:has(del) {
      opacity: 1;
    }

    &[data-archived] table del {
      color: var(--muted-text);
    }
  }
</style>
