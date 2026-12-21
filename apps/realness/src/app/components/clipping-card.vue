<template>
  <question-card
    v-if="shown"
    title="Waiting for you"
    question="Where should it go?"
    :items="queue"
    :item-key="clipping => clipping.file"
    :answers="answers"
    :send="file"
    :revert="unfile"
    :done="folder => `Filed in ${short(folder)}`"
    :left="left"
    empty="All clippings filed."
    @answered="on_answered"
    @discuss="on_discuss">
    <template #item="{ item }">
      <section
        itemprop="itemListElement"
        itemscope
        itemtype="/Clipping"
        :itemid="item.itemid || undefined">
        <img
          v-if="item.image"
          :src="item.image"
          alt=""
          loading="lazy"
          itemprop="image"
          @error="item.image = ''" />
        <h3>
          <a v-if="item.itemid" :href="`/vault${item.itemid}`" itemprop="name">
            {{ item.title }}
          </a>
          <span v-else itemprop="name">{{ item.title }}</span>
        </h3>
        <p v-if="host(item)">
          <a :href="item.source" target="_blank" rel="noopener" itemprop="url">
            {{ host(item) }}
          </a>
          <time v-if="item.published" itemprop="datePublished">
            {{ item.published }}
          </time>
        </p>
        <p v-if="item.description" itemprop="description">
          {{ item.description }}
        </p>
        <blockquote v-if="item.excerpt" itemprop="text">
          {{ item.excerpt }}
        </blockquote>
      </section>
    </template>
    <template #more="{ item, choose }">
      <nav v-if="!browsing" aria-label="Another folder">
        <button type="button" @click="browsing = true">Another folder</button>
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
          <button type="button" @click="choose(folder)">
            <strong>{{ short(folder) }}</strong>
            <small v-if="samples.get(folder)?.length">
              with {{ samples.get(folder).join(', ') }}
            </small>
          </button>
        </li>
      </menu>
    </template>
  </question-card>
</template>

<script setup>
  import QuestionCard from '@/components/question-card.vue'
  import { computed, onMounted as on_mounted, ref } from 'vue'
  import { parse_clippings } from '@/utils/clippings'
  import { settled_token } from '@/utils/settled-user'
  import { discuss_item } from '@/utils/chat-discuss'
  import { use_home_view } from '@/use/home-view'

  const PICKS = 4
  const PERCENT = 100

  const loaded = ref(false)
  const queue = ref([])
  const folders = ref([])
  const recent = ref([])
  const samples = ref(new Map())
  const browsing = ref(false)
  const open_area = ref('')

  const shown = computed(() => loaded.value && queue.value.length > 0)
  const left = n => {
    if (!n) return 'done'
    return `${n} clipping${n === 1 ? '' : 's'} ${n === 1 ? 'needs' : 'need'} a folder`
  }
  const host = item => {
    if (!item.source) return ''
    try {
      return new URL(item.source).hostname.replace(/^www\./, '')
    } catch {
      return item.source
    }
  }
  const picks = item =>
    [...new Set([item.folder, ...recent.value].filter(Boolean))]
      .filter(folder => folders.value.includes(folder))
      .slice(0, PICKS)

  const answers = item => {
    const choices = picks(item).map(folder => {
      const note =
        folder === item.folder && item.confidence
          ? `Jev's pick ${Math.round(item.confidence * PERCENT)}%`
          : ''
      return {
        value: folder,
        label: short(folder),
        note,
        guess: folder === item.folder
      }
    })
    if (item.folder && !choices.some(choice => choice.guess))
      choices.push({
        value: item.folder,
        label: short(item.folder),
        note: item.confidence
          ? `Jev's pick ${Math.round(item.confidence * PERCENT)}%`
          : '',
        guess: true
      })

    return choices
  }

  const area_of = folder =>
    folder.startsWith('Areas/') ? 'Areas' : (folder.split('/')[1] ?? '')
  const areas = computed(() => [...new Set(folders.value.map(area_of))])
  const area_folders = computed(() =>
    folders.value.filter(folder => area_of(folder) === open_area.value)
  )

  const short = folder => folder.replace(/^(?:Resources|Areas)\//, '')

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
    loaded.value = true
  }

  const file = async (clipping, folder) => {
    const response = await fetch('/v1/vault/clippings/file', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await auth()) },
      body: JSON.stringify({
        path: clipping.file,
        folder,
        kind: clipping.kind
      })
    })
    if (!response.ok)
      throw new Error((await response.text()) || 'Could not file it.')

    recent.value = [folder, ...recent.value.filter(item => item !== folder)]
    browsing.value = false
    open_area.value = ''
  }

  const unfile = async (clipping, folder) => {
    const response = await fetch('/v1/vault/clippings/unfile', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await auth()) },
      body: JSON.stringify({
        path: `${folder}/${clipping.file.replace(/^Clippings\//, '')}`
      })
    })
    if (!response.ok)
      throw new Error((await response.text()) || 'Could not undo it.')
  }

  const on_discuss = clipping => {
    const link = clipping.itemid
      ? `${location.origin}/vault${clipping.itemid}`
      : clipping.source || ''
    discuss_item(clipping.title, link)
    const { shows, toggle_chat } = use_home_view()
    if (!shows.value.chat) toggle_chat()
  }

  const on_answered = () => {
    browsing.value = false
    open_area.value = ''
  }

  on_mounted(load)
</script>

<style lang="stylus">
  article[aria-label='Dashboard'] > section > article[data-kind='waiting'] {
    [itemprop='itemListElement'] {
      transition: opacity 0.25s ease-out, translate 0.25s ease-out;

      @media (prefers-reduced-motion: reduce) {
        transition: none;
      }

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

      h3 {
        margin: 0;
        font-size: 1.375rem;
        line-height: 1.25;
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

    menu[aria-label='Folders in area'] button {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: 2px;
    }
  }

  @starting-style {
    article[aria-label='Dashboard'] > section > article[data-kind='waiting'] [itemprop='itemListElement'] {
      opacity: 0;
      translate: 0 calc(var(--base-line) / 2);
    }
  }
</style>
