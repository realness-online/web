<template>
  <article
    v-if="shown"
    itemscope
    itemtype="https://schema.org/ItemList"
    data-kind="waiting"
    aria-label="Waiting for you">
    <header>
      <h2>Waiting for you</h2>
      <small aria-live="polite">{{ left_label }}</small>
    </header>
    <meter
      min="0"
      :max="total"
      :value="filed"
      :aria-label="`${filed} of ${total} filed`" />
    <p v-if="!queue.length" role="status">All clippings filed.</p>
    <section
      v-else
      :key="current.file"
      itemprop="itemListElement"
      itemscope
      itemtype="/Clipping"
      :itemid="current.itemid || undefined">
      <img
        v-if="current.image"
        :src="current.image"
        alt=""
        loading="lazy"
        itemprop="image"
        @error="current.image = ''" />
      <h3>
        <a
          v-if="current.itemid"
          :href="`/vault${current.itemid}`"
          itemprop="name">
          {{ current.title }}
        </a>
        <span v-else itemprop="name">{{ current.title }}</span>
      </h3>
      <p v-if="host">
        <a :href="current.source" target="_blank" rel="noopener" itemprop="url">
          {{ host }}
        </a>
        <time v-if="current.published" itemprop="datePublished">
          {{ current.published }}
        </time>
      </p>
      <p v-if="current.description" itemprop="description">
        {{ current.description }}
      </p>
      <blockquote v-if="current.excerpt" itemprop="text">
        {{ current.excerpt }}
      </blockquote>
      <h4>Where should it go?</h4>
      <menu aria-label="File in">
        <li v-for="folder in picks" :key="folder">
          <button
            type="button"
            :data-guess="folder === current.folder ? '' : undefined"
            :disabled="filing"
            @click="file(folder)">
            <strong>{{ short(folder) }}</strong>
            <small v-if="folder === current.folder"
              >Jev's pick {{ percent }}</small
            >
            <small v-if="samples.get(folder)?.length">
              with {{ samples.get(folder).join(', ') }}
            </small>
          </button>
        </li>
      </menu>
      <nav v-if="!browsing" aria-label="Another folder">
        <button type="button" :disabled="filing" @click="browsing = true">
          Another folder
        </button>
      </nav>
      <nav v-else aria-label="Areas">
        <button
          v-for="area in areas"
          :key="area"
          type="button"
          :aria-pressed="String(area === open_area)"
          @click="open_area = area === open_area ? '' : area">
          {{ area }}
        </button>
      </nav>
      <menu v-if="browsing && open_area" aria-label="Folders in area">
        <li v-for="folder in area_folders" :key="folder">
          <button type="button" :disabled="filing" @click="file(folder)">
            <strong>{{ short(folder) }}</strong>
            <small v-if="samples.get(folder)?.length">
              with {{ samples.get(folder).join(', ') }}
            </small>
          </button>
        </li>
      </menu>
      <footer>
        <button
          type="button"
          :disabled="filing || queue.length < 2"
          @click="later">
          Later
        </button>
      </footer>
    </section>
    <p v-if="note" role="status">{{ note }}</p>
  </article>
</template>

<script setup>
  const PERCENT = 100
  import { computed, onMounted as on_mounted, ref } from 'vue'
  import { parse_clippings } from '@/utils/clippings'
  import { settled_token } from '@/utils/settled-user'

  const PICKS = 4

  const loaded = ref(false)
  const filing = ref(false)
  const note = ref('')
  const queue = ref([])
  const folders = ref([])
  const recent = ref([])
  const samples = ref(new Map())
  const browsing = ref(false)
  const open_area = ref('')
  const filed = ref(0)
  const total = ref(0)

  const current = computed(() => queue.value[0] ?? {})
  const shown = computed(() => loaded.value && total.value > 0)
  const left_label = computed(() => {
    const n = queue.value.length
    if (!n) return 'done'
    return `${n} clipping${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} a folder`
  })
  const percent = computed(() =>
    current.value.confidence
      ? `${Math.round(current.value.confidence * PERCENT)}%`
      : ''
  )
  const host = computed(() => {
    if (!current.value.source) return ''
    try {
      return new URL(current.value.source).hostname.replace(/^www\./, '')
    } catch {
      return current.value.source
    }
  })
  const picks = computed(() =>
    [...new Set([current.value.folder, ...recent.value].filter(Boolean))]
      .filter(folder => folders.value.includes(folder))
      .slice(0, PICKS)
  )

  const area_of = folder => folder.split('/')[1] ?? ''
  const areas = computed(() => [...new Set(folders.value.map(area_of))])
  const area_folders = computed(() =>
    folders.value.filter(folder => area_of(folder) === open_area.value)
  )

  const short = folder => folder.replace(/^Resources\//, '')

  const auth = async () => {
    const token = await settled_token()
    return token ? { authorization: `Bearer ${token}` } : {}
  }

  const load = async () => {
    const response = await fetch('/v1/vault/clippings', {
      headers: await auth()
    })
    if (!response.ok) return
    const data = parse_clippings(await response.text())
    queue.value = data.clippings
    folders.value = data.folders
    samples.value = data.samples
    total.value = data.clippings.length
    loaded.value = true
  }

  const file = async folder => {
    const [clipping] = queue.value
    if (!folder || !clipping || filing.value) return
    filing.value = true
    note.value = ''
    const response = await fetch('/v1/vault/clippings/file', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await auth()) },
      body: JSON.stringify({
        path: clipping.file,
        folder,
        kind: clipping.kind
      })
    })
    filing.value = false
    if (!response.ok) {
      note.value = (await response.text()) || 'Could not file it.'
      return
    }
    recent.value = [folder, ...recent.value.filter(item => item !== folder)]
    queue.value = queue.value.slice(1)
    filed.value += 1
    browsing.value = false
    open_area.value = ''
    note.value = `Filed in ${short(folder)}`
  }

  const later = () => {
    note.value = ''
    browsing.value = false
    open_area.value = ''
    queue.value = [...queue.value.slice(1), queue.value[0]]
  }

  on_mounted(load)
</script>

<style lang="stylus">
  article[aria-label='Dashboard'] > section > article[aria-label='Waiting for you'] {
    display: flex;
    flex-direction: column;
    gap: calc(var(--base-line) / 2);
    overflow: hidden;

    > p[role='status'] {
      margin: 0;
      color: var(--muted-text);
      font-size: 0.85rem;
    }

    > meter {
      inline-size: 100%;
      block-size: 6px;
    }

    > section {
      display: flex;
      flex-direction: column;
      gap: calc(var(--base-line) / 3);

      img {
        inline-size: 100%;
        max-block-size: 9rem;
        object-fit: cover;
        border-radius: calc(var(--base-line) / 4);
      }

      time {
        margin-inline-start: calc(var(--base-line) / 2);
      }

      blockquote {
        margin: 0;
        padding-inline-start: calc(var(--base-line) / 2);
        border-inline-start: 2px solid var(--heat);
        font-size: 0.85rem;
      }

      h4 {
        margin: calc(var(--base-line) / 2) 0 0;
        font-size: 0.85rem;
        color: var(--muted-text);
      }

      h3 {
        margin: 0;
        font-size: 1rem;
        line-height: 1.3;
      }

      p {
        margin: 0;
        color: var(--muted-text);
        font-size: 0.85rem;
      }

      p[itemprop='description'] {
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      menu {
        display: flex;
        flex-direction: column;
        gap: calc(var(--base-line) / 3);
        margin: calc(var(--base-line) / 3) 0 0;
        padding: 0;
        list-style: none;

        button {
          inline-size: 100%;
          min-block-size: 2.75rem;
          padding: calc(var(--base-line) / 3) calc(var(--base-line) * 0.75);
          border-radius: calc(var(--base-line) / 3);
          font-size: 0.9rem;
          text-align: start;
        }

        button {
          display: flex;
          flex-direction: column;
          align-items: start;
          gap: 2px;
          color: var(--text);
          text-transform: none;

          strong {
            color: var(--text);
            font-size: 1rem;
          }

          small {
            color: var(--muted-text);
            font-size: 0.8rem;
          }
        }

        button[data-guess] {
          border: 2px solid var(--heat);
          background: unquote('color-mix(in oklab, var(--heat) 22%, var(--surface))');
        }
      }

      nav {
        display: flex;
        flex-wrap: wrap;
        gap: calc(var(--base-line) / 4);

        button {
          min-block-size: 2.75rem;
          padding-inline: calc(var(--base-line) * 0.75);
          border-radius: 999px;
          font-size: 0.85rem;

          &[aria-pressed='true'] {
            background: var(--heat);
            border-color: var(--heat);
            color: var(--surface);
          }
        }
      }

      footer button {
        min-block-size: 2.75rem;
      }
    }

  }
</style>
