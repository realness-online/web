<template>
  <p v-if="message" role="status">{{ message }}</p>
  <template v-else>
    <nav aria-label="Related">
      <router-link :to="`/vault${wanted().note}`">Done</router-link>
    </nav>
    <figure ref="holder" aria-label="Poster and its shapes" />
    <p v-if="saved" role="status">Saved to {{ saved }}</p>
  </template>
</template>

<script setup>
  import {
    createApp as create_app,
    nextTick as next_tick,
    onMounted as on_mounted,
    ref
  } from 'vue'
  import { useRoute as use_route } from 'vue-router'
  import AsMaskPen from '@/components/posters/as-mask-pen.vue'
  import { use_mask_pen } from '@/use/mask-pen'
  import { save_poster_where } from '@/use/poster-save'
  import { settled_token } from '@/utils/settled-user'

  const SVG_NS = 'http://www.w3.org/2000/svg'
  const route = use_route()
  const message = ref('Loading')
  const holder = ref(null)
  const saved = ref('')
  const mask_pen = use_mask_pen()

  const wanted = () => ({
    note: String(route.query.note ?? ''),
    name: String(route.query.name ?? ''),
    path: String(route.query.path ?? '')
  })

  /** The pen saves to the plan's file, and says where it went. */
  const save = async element => {
    const path = await save_poster_where(element, { save: wanted().path })
    if (path) saved.value = path
  }

  /**
   * The poster as the app holds one: the drawing, and its shapes in a hidden
   * defs element beside it, which is where the mask pen reads them.
   */
  const build = text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
    const poster = doc.querySelector('svg')
    if (!poster) return null
    const defs = document.createElementNS(SVG_NS, 'svg')
    defs.setAttribute('data-poster-symbol-defs', '')
    defs.setAttribute('aria-hidden', 'true')
    defs.hidden = true
    const inner = document.createElementNS(SVG_NS, 'defs')
    for (const symbol of poster.querySelectorAll('symbol')) inner.append(symbol)
    defs.append(inner)
    return { poster, defs }
  }

  const mount_pen = async poster => {
    await next_tick()
    const itemid = poster.getAttribute('itemid')
    if (!itemid) {
      message.value = 'That file is not a poster.'
      return
    }
    const seam = document.createElementNS(SVG_NS, 'g')
    poster.append(seam)
    const app = create_app(AsMaskPen, { itemid })
    app.provide('mask-pen', mask_pen)
    app.provide('poster-save', save)
    app.mount(seam)
    mask_pen.active.value = true
  }

  on_mounted(async () => {
    const { note, name } = wanted()
    if (!note || !name) {
      message.value = 'That poster has no project to load it from.'
      return
    }
    const token = await settled_token()
    const response = await fetch(
      `/v1/vault/attachment?itemid=${encodeURIComponent(note)}&name=${encodeURIComponent(name)}`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} }
    )
    if (!response.ok) {
      message.value = 'That poster could not load.'
      return
    }
    const built = build(await response.text())
    if (!built) {
      message.value = 'That file is not a poster.'
      return
    }
    message.value = ''
    await next_tick()
    holder.value.append(built.poster, built.defs)
    await mount_pen(built.poster)
  })
</script>
