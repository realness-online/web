<script setup>
  import { computed, ref, watch } from 'vue'
  import { cells_of, find_edges, found_edges } from '@/use/poster-edges'
  import { as_query_id } from '@/utils/itemid'

  const props = defineProps({
    itemid: {
      type: String,
      required: true
    },
    fragments: {
      type: Array,
      required: true
    },
    shown: {
      type: Boolean,
      default: true
    },
    paints: {
      type: Array,
      default: () => []
    }
  })

  const WEAKEST = 0.15
  const TIERS = 4
  const THICKEST = 2.25
  const TIER_MIDDLE = 0.5
  const STRENGTH_CURVE = 0.6

  /** @param {number} strength */
  const tier_of = strength =>
    Math.min(
      TIERS - 1,
      Math.floor(((strength - WEAKEST) / (1 - WEAKEST)) * TIERS)
    )

  /** @param {number} strength */
  const paint_of = strength =>
    props.paints.length
      ? props.paints[Math.min(props.paints.length - 1, tier_of(strength))]
      : 'black'

  const tiers = computed(() =>
    Array.from({ length: TIERS }, (unused, tier) => {
      const strength = WEAKEST + ((tier + TIER_MIDDLE) / TIERS) * (1 - WEAKEST)
      return {
        tier,
        moves: true,
        strength: strength.toFixed(2),
        edges: edges.value.filter(edge => tier_of(edge.strength) === tier)
      }
    }).filter(group => group.edges.length)
  )

  /** @type {import('vue').Ref<(import('@/utils/close-edges').Edge)[]>} */
  const edges = ref([])

  watch(
    () => props.fragments.join(' '),
    async key => {
      if (!key) {
        edges.value = []
        return
      }
      const cached = found_edges.get(key)
      if (cached) {
        edges.value = cached
        return
      }
      const found = (
        await find_edges(cells_of(/** @type {string[]} */ (props.fragments)))
      )
        .filter(edge => edge.strength >= WEAKEST)
        .map(edge => ({ ...edge, strength: edge.strength ** STRENGTH_CURVE }))
      found_edges.set(key, found)
      if (key === props.fragments.join(' ')) edges.value = found
    },
    { immediate: true }
  )

  /** @param {AnimationEvent} event */
  const start_flow = event => {
    if (event.animationName !== 'edges-draw') return
    const group = /** @type {Element} */ (event.currentTarget)
    const flow = group
      .closest('svg')
      ?.querySelector(`animate[itemprop="edges"][href="#${group.id}"]`)
    if (flow instanceof SVGAnimationElement) flow.beginElement()
  }
</script>

<template>
  <g data-edges :data-shown="shown" pointer-events="none">
    <g
      v-for="group in tiers"
      :key="group.tier"
      :id="`${as_query_id(itemid)}-edges-${group.tier}`"
      :data-flow="group.moves ? 'move' : 'still'"
      :style="{ '--strength': group.strength }"
      @animationstart="start_flow">
      <path
        v-for="(edge, index) in group.edges"
        :key="index"
        :d="edge.d"
        :stroke="paint_of(edge.strength)"
        pathLength="1"
        :style="{
          '--width': Math.min(THICKEST, 0.45 + 2.75 * edge.strength).toFixed(2)
        }"
        :stroke-opacity="Math.min(0.8, 0.2 + 0.7 * edge.strength).toFixed(2)" />
    </g>
  </g>
</template>

<style lang="stylus">
  g[data-edges] {
    fill: none;
    stroke-linecap: butt;
    stroke-linejoin: round;
    stroke-dashoffset: 0;
    mix-blend-mode: overlay;
    & path {
      stroke-width: calc(var(--width) * var(--ink));
      stroke-dasharray: 1 1;
      stroke-dashoffset: inherit;
    }
    &[data-shown='true'] > g {
      animation: edges-draw unquote('var(--duration-swing)') ease-settle backwards;
      animation-delay: unquote('calc((1 - var(--strength)) * var(--duration-swing) * 0.25)');
    }
    &[data-shown='false'] > g {
      stroke-dashoffset: -1.05;
      visibility: hidden;
      animation: edges-erase unquote('var(--duration-swing)') ease-exit backwards;
      animation-delay: unquote('calc(var(--strength) * var(--duration-swing) * 0.75)');
    }
  }

  g[data-edges] > g[data-flow='still'] {
    stroke-linecap: round;
  }

  @property --ink {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }

  @keyframes edges-erase {
    from {
      stroke-dashoffset: 0;
      visibility: visible;
      --ink: 1;
    }
    to {
      --ink: 0;
    }
  }

  @keyframes edges-draw {
    from {
      stroke-dashoffset: 1.05;
      --ink: 0;
    }
  }
</style>
