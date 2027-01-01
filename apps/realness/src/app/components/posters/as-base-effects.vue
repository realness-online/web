<script setup>
  import { computed, watchEffect as watch_effect } from 'vue'
  import { use as use_pattern } from '@/use/pattern'
  import css_var from '@/utils/css-var'
  import {
    stroke as stroke_pref,
    shadow as shadow_pref,
    mosaic as mosaic_pref
  } from '@/utils/preference'
  import {
    STROKE_OPACITY,
    STROKE_WIDTH,
    STROKE_DASH,
    OUTLINE
  } from '@/utils/poster-stroke'

  const props = defineProps({
    /** The base poster's parts, from `base_parts`. */
    base: {
      type: Object,
      required: true
    },
    /** The element around the base SVG; the fades are set on it. */
    root: {
      type: Object,
      required: true
    },
    /** The outlines stay hidden until their animation runs. */
    waiting: {
      type: Boolean,
      default: false
    }
  })

  const FILL_OPACITY = 0.9
  /** The paint each shade's outline takes, as `as-symbol-shadow.vue` gave it. */
  const STROKE_PAINT = {
    light: 'horizontal-medium',
    regular: 'vertical-bold',
    medium: 'vertical-background',
    bold: 'radial-light'
  }

  const {
    vector,
    fragment,
    background_visible,
    light_visible,
    regular_visible,
    medium_visible,
    bold_visible
  } = use_pattern()

  const visible = {
    light: light_visible,
    regular: regular_visible,
    medium: medium_visible,
    bold: bold_visible
  }

  const ink_only = computed(
    () => !shadow_pref.value && !mosaic_pref.value && stroke_pref.value
  )

  watch_effect(() => {
    const { style } = /** @type {HTMLElement} */ (props.root)
    style.setProperty(
      '--shade-fill',
      String(shadow_pref.value ? FILL_OPACITY : 0)
    )
    style.setProperty(
      '--background-opacity',
      background_visible.value && !ink_only.value ? '1' : '0'
    )
    for (const shade of Object.keys(STROKE_DASH))
      style.setProperty(`--${shade}-opacity`, visible[shade].value ? '1' : '0')
    if (ink_only.value && background_visible.value)
      props.root.setAttribute('data-ink-only', '')
    else props.root.removeAttribute('data-ink-only')
  })

  /** @param {string} shade */
  const stroke_of = shade => {
    if (ink_only.value) return css_var('--pumice').trim()
    return (
      vector.value?.[shade]?.style?.color ||
      `url(${fragment(STROKE_PAINT[shade])})`
    )
  }

  const outlines = computed(() =>
    props.base.shades.map(shade => {
      const outlined = Boolean(stroke_pref.value && visible[shade.shade]?.value)
      return {
        ...shade,
        stroke: stroke_of(shade.shade),
        dash: STROKE_DASH[shade.shade],
        opacity: outlined ? STROKE_OPACITY : '0',
        width: outlined ? STROKE_WIDTH : '0'
      }
    })
  )
</script>

<template>
  <g
    data-outlines
    pointer-events="none"
    :data-waiting="waiting || undefined"
    :transform="base.shadows_transform">
    <path
      v-for="outline in outlines"
      :key="outline.id"
      :id="`${outline.id}${OUTLINE}`"
      :d="outline.d"
      :mask="outline.mask"
      fill="none"
      :stroke="outline.stroke"
      :stroke-opacity="outline.opacity"
      :stroke-width="outline.width"
      stroke-dashoffset="0"
      :stroke-dasharray="outline.dash" />
  </g>
</template>

<style>
  @property --shade-fill {
    syntax: '<number>';
    inherits: true;
    initial-value: 0.9;
  }
  @property --background-opacity {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }
  @property --light-opacity {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }
  @property --regular-opacity {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }
  @property --medium-opacity {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }
  @property --bold-opacity {
    syntax: '<number>';
    inherits: true;
    initial-value: 1;
  }

  g[data-poster-base] {
    transition:
      --shade-fill var(--duration-subject) var(--ease-exit),
      --background-opacity var(--duration-subject) var(--ease-exit),
      --light-opacity var(--duration-subject) var(--ease-exit),
      --regular-opacity var(--duration-subject) var(--ease-exit),
      --medium-opacity var(--duration-subject) var(--ease-exit),
      --bold-opacity var(--duration-subject) var(--ease-exit);
  }
  path[data-shade] {
    fill-opacity: var(--shade-fill);
  }
  path[data-shade='light'] {
    opacity: var(--light-opacity);
  }
  path[data-shade='regular'] {
    opacity: var(--regular-opacity);
  }
  path[data-shade='medium'] {
    opacity: var(--medium-opacity);
  }
  path[data-shade='bold'] {
    opacity: var(--bold-opacity);
  }
  rect[data-shade='background'] {
    opacity: var(--background-opacity);
  }
  svg[itemtype$='/VisualArtwork'] {
    &:has(g[data-poster-base][data-ink-only]) {
      background-color: var(--graphite-lighten);
    }
  }

  g[data-outlines] {
    transition: opacity var(--duration-subject) var(--ease-exit);
    &[data-waiting] {
      opacity: 0;
    }
  }
  g[data-outlines] > path {
    stroke-miterlimit: 3.14;
    stroke-linecap: round;
    transition:
      stroke-opacity var(--duration-quick) var(--ease-exit),
      stroke-width var(--duration-quick) var(--ease-exit);
  }
</style>
