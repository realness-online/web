import { ref, toValue as to_value, watch } from 'vue'
import { useIntersectionObserver as use_intersect } from '@vueuse/core'
import {
  INTERSECTION_THRESHOLDS,
  measure_rect,
  measure_visibility
} from '@/utils/intersection'

/**
 * Track coarse and full viewport visibility for a poster figure element.
 *
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} element_ref
 * @param {{ force_intersecting?: import('vue').MaybeRefOrGetter<boolean> }} [options]
 */
export const use_poster_viewport_visibility = (element_ref, options = {}) => {
  const intersecting = ref(false)
  const in_view = ref(false)
  /** On only while the poster is fully in view. */
  const attending = ref(false)

  const sync = () => {
    const el = to_value(element_ref)
    if (!el) {
      intersecting.value = false
      in_view.value = false
      attending.value = false
      return
    }
    const measured = measure_visibility(el)
    intersecting.value = measured.intersecting
    in_view.value = measured.in_view
    attending.value = measured.full
  }

  use_intersect(
    element_ref,
    entries => {
      const entry = entries.at(-1)
      if (!entry?.isIntersecting) {
        intersecting.value = false
        in_view.value = false
        attending.value = false
        return
      }
      const measured = measure_rect(entry.boundingClientRect)
      intersecting.value = true
      in_view.value = measured.in_view
      attending.value = measured.full
    },
    { threshold: INTERSECTION_THRESHOLDS }
  )

  if (options.force_intersecting)
    watch(
      () => to_value(options.force_intersecting),
      force => {
        if (force) intersecting.value = true
      },
      { immediate: true }
    )

  return { intersecting, in_view, attending, sync }
}
