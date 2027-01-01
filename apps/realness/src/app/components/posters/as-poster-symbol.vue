<script setup>
  /** @typedef {import('@/types').Id} Id */
  import { computed } from 'vue'
  import AsSymbol from '@/components/posters/as-symbol'
  import AsSymbolShadow from '@/components/posters/as-symbol-shadow'
  import { use_base_poster } from '@/use/base-poster'
  import { as_layer_id } from '@/utils/itemid'
  import { geology_layers } from '@/use/poster'
  import { use_deferred_unmount } from '@/use/deferred-unmount'
  import { mosaic } from '@/utils/preference'

  const props = defineProps({
    itemid: {
      type: String,
      required: true
    },
    vector: {
      type: Object,
      default: null
    },
    shown: {
      type: Boolean,
      default: false
    },
    /** When set, overrides mosaic for whether cutout symbols are defined. */
    show_cutout_symbols: {
      type: Boolean,
      default: undefined
    }
  })

  const layer_defs_on = computed(() =>
    props.show_cutout_symbols !== undefined
      ? props.show_cutout_symbols
      : mosaic.value
  )

  /**
   * Every cutout the poster has, not only the ones switched on.
   *
   * A symbol reads its geometry out of idb when it mounts, so tying the defs
   * to the preferences put that read on the key press: the layer sat still for
   * as long as the read took, then faded. Same press, different wait each
   * time. Defs are not drawn - only the `use` in as-svg draws - so keeping
   * them resident costs nothing on screen and makes every press immediate.
   * The default has all five on anyway, so this is the DOM the app already
   * carries.
   */
  const defined_layers = computed(() => {
    if (!layer_defs_on.value) return []
    return [...geology_layers]
      .reverse()
      .filter(layer => props.vector?.cutouts?.[layer])
  })

  const { keys: held_layers } = use_deferred_unmount(
    () => defined_layers.value,
    { steps: geology_layers.length - 1 }
  )

  /** A poster drawn from its base keeps its shapes in the base SVG on screen. */
  const { on: base_on, failed } = use_base_poster(() => props.itemid)
  const old_way = computed(() => !base_on || failed.value)
</script>

<template>
  <svg
    v-if="shown && old_way"
    data-poster-symbol-defs
    aria-hidden="true"
    hidden>
    <defs>
      <as-symbol-shadow />
      <as-symbol
        v-for="layer in held_layers"
        :key="as_layer_id(/** @type {Id} */ (itemid), layer)"
        :itemid="as_layer_id(/** @type {Id} */ (itemid), layer)" />
    </defs>
  </svg>
</template>
