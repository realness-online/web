<script setup>
  import { ref, computed, watch, onMounted as mounted, inject } from 'vue'
  import { as_query_id, as_fragment_id, as_layer_id } from '@/utils/itemid'
  import { collect_geology_paths } from '@/utils/geology'
  import { POSTER_SHAPES } from '@/utils/poster-base'
  import { read_subjects } from '@/utils/subjects'
  import { shadow_layers } from '@/use/poster-morph'
  import { DIM } from '@/utils/poster-stroke'
  import { shadow, light, regular, medium, bold } from '@/utils/preference'

  const props = defineProps({
    itemid: {
      type: String,
      required: true
    },
    base: {
      type: Boolean,
      default: false
    },
    /** @type {import('vue').PropType<import('@/use/base-poster').Base_Shade[]>} */
    shades: {
      type: Array,
      default: () => []
    },
    shadows_transform: {
      type: String,
      default: null
    }
  })

  const mask_pen = inject('mask-pen', null)
  const symbols_ready = inject('mask-pen-symbols-ready', null)

  const root = ref(null)
  /** @type {import('vue').Ref<{ key: string, d: string, transform?: string }[]>} */
  const geometry = ref([])

  const resolve_geometry = () => {
    const svg = root.value?.ownerSVGElement
    const figure = svg?.closest('figure:has([itemtype$="/VisualArtwork"])')
    const symbol_defs = figure?.querySelector(POSTER_SHAPES)
    geometry.value =
      collect_geology_paths(
        symbol_defs,
        /** @type {import('@/types').Id} */ (props.itemid)
      ) ?? []
  }

  mounted(resolve_geometry)
  watch(
    () => symbols_ready?.value,
    ready => {
      if (ready) resolve_geometry()
    }
  )

  const subject_masks = computed(() => {
    const svg = root.value?.ownerSVGElement
    const live = mask_pen?.subjects.value ?? []
    const persisted = read_subjects(
      svg,
      /** @type {import('@/types').Id} */ (props.itemid)
    )
    const subjects = live.length ? live : persisted
    const by_key = new Map(geometry.value.map(p => [p.key, p]))
    return subjects.map(subject => ({
      id: subject.id,
      paths: [...subject.keys].map(key => by_key.get(key)).filter(Boolean)
    }))
  })

  const query = add => {
    if (!props.itemid) return add
    if (add) return `${as_query_id(props.itemid)}-${add}`
    return as_query_id(props.itemid)
  }
  const as_url = add => `url(${as_fragment_id(props.itemid)}-${add})`

  /**
   * Luminance the cutout-dim mask paints over shadow geometry. While morph
   * runs, cutouts rise to 0.7 base opacity (as-svg.vue's
   * CUTOUT_MORPH_OPACITY); 0.7 x 0.5 drops them to ~0.35 wherever shadow
   * actually is, so the moving shadow reads through strongly - tuned by
   * eye, deeper than the 0.5 static blend.
   * Browsers disagree on the color space mask luminance is computed in - this
   * value is tuned by eye against the 0.5 target, not trusted math.
   */
  const SHADOW_DIM_GRAY = 0.5
  const gray = SHADOW_DIM_GRAY
  const flatten_matrix = `0 0 0 ${gray} 0  0 0 0 ${gray} 0  0 0 0 ${gray} 0  0 0 0 1 0`

  const shade_prefs = { light, regular, medium, bold }

  /**
   * A copy dims the cutouts only where its shade shows, as the old `<use>`
   * copies did by following the shade itself.
   * @param {string} shade
   */
  const dim_opacity = shade =>
    shadow.value && shade_prefs[shade]?.value ? 1 : 0

  const shadow_fragment = layer =>
    `#${as_query_id(as_layer_id(/** @type {import('@/types').Id} */ (props.itemid), 'shadows'))}-${layer}`
</script>

<template>
  <g ref="root">
    <mask
      v-if="!base"
      :id="query('horizontal-mask')"
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse">
      <rect
        width="100%"
        height="100%"
        :fill="as_url('horizontal-background')" />
    </mask>
    <mask
      v-if="!base"
      :id="query('radial-mask')"
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse">
      <rect width="100%" height="100%" :fill="as_url('radial-background')" />
    </mask>
    <mask
      v-if="!base"
      :id="query('vertical-mask')"
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse">
      <rect width="100%" height="100%" :fill="as_url('vertical-background')" />
    </mask>
    <filter
      :id="query('cutout-shadow-flatten')"
      color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" :values="flatten_matrix" />
    </filter>
    <mask
      :id="query('cutout-shadow-dim')"
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse">
      <rect width="100%" height="100%" fill="#fff" />
      <g
        v-if="shades.length"
        :filter="as_url('cutout-shadow-flatten')"
        :transform="shadows_transform">
        <path
          v-for="shade in shades"
          :key="shade.id"
          :id="`${shade.id}${DIM}`"
          :d="shade.d"
          :mask="shade.mask"
          :style="{ opacity: dim_opacity(shade.shade) }"
          fill="#fff"
          fill-opacity="0.9"
          fill-rule="evenodd" />
      </g>
      <g v-else :filter="as_url('cutout-shadow-flatten')">
        <use
          v-for="layer in shadow_layers"
          :key="layer"
          :href="shadow_fragment(layer)" />
      </g>
    </mask>
    <mask
      v-for="subject in subject_masks"
      :key="subject.id"
      :id="query(`subjects/${subject.id}`)"
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse">
      <path
        v-for="p in subject.paths"
        :key="p.key"
        :d="p.d"
        :transform="p.transform"
        fill="#fff" />
    </mask>
  </g>
</template>

<style>
  mask[id$='cutout-shadow-dim'] path {
    transition: opacity var(--duration-subject) var(--ease-exit);
  }
</style>
