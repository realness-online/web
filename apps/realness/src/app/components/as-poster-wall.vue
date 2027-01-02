<script setup>
  import {
    ref,
    shallowRef as shallow_ref,
    computed,
    watch,
    onMounted as mounted,
    onBeforeUnmount as before_unmount
  } from 'vue'
  import { as_author, as_created_at } from '@/utils/itemid'
  import { thoughts_for_author } from '@/utils/thoughts'

  const props = defineProps({
    posters: {
      type: Array,
      required: false,
      default: () => []
    },
    statements: {
      type: Array,
      required: false,
      default: () => []
    }
  })

  const OVERSCROLL = 1000
  const ASPECT = 1.7778
  const FULL_LANE_RATIO = 0.75
  const MIN_LANE_WIDTH = 325
  const MIN_LANE_WIDTH_LARGE = 420
  const LARGE_BEGINS = 1024
  const GAPS_PER_BASE_LINE = 12
  const DEFAULT_VIEW_HEIGHT = 800
  const SAME_RATIO = 0.01
  const DEFAULT_WIDTH = 1024
  const TALL = 1
  const MAX_SLICES = 5
  const UNLOADED = '0 0 16 16'

  const wall_ref = ref(/** @type {HTMLElement | null} */ (null))
  const width = ref(DEFAULT_WIDTH)
  const scroll_top = ref(0)
  const view_height = ref(
    typeof window === 'undefined' ? DEFAULT_VIEW_HEIGHT : innerHeight
  )
  const wall_top = ref(0)
  const ratios = shallow_ref(new Map())

  const newest = items =>
    Math.max(0, ...items.map(item => as_created_at(item.id) ?? 0))

  /** Each thought's posters, oldest first; the newest thought first. */
  const groups = computed(() => {
    const by_author = new Map()
    for (const item of [
      ...(props.posters ?? []),
      ...(props.statements ?? [])
    ]) {
      const author = as_author(item.id)
      const items = by_author.get(author) ?? []
      items.push(item)
      by_author.set(author, items)
    }
    const found = []
    for (const items of by_author.values())
      for (const thought of thoughts_for_author(items)) {
        const posters = [...(thought.posters ?? [])].sort(
          (a, b) => (as_created_at(a.id) ?? 0) - (as_created_at(b.id) ?? 0)
        )
        if (posters.length) found.push(posters)
      }
    return found.sort((a, b) => newest(b) - newest(a))
  })

  const order = ref(/** @type {string[]} */ ([]))
  const dragging = ref('')
  const preview = ref(/** @type {string[] | null} */ (null))
  const SETTLE = 300
  let hovered = ''
  let settled_at = 0

  /** Thoughts in the order dragged this visit; new thoughts lead. */
  const ordered = computed(() => {
    const keys = preview.value ?? order.value
    if (!keys.length) return groups.value
    const by_key = new Map(groups.value.map(group => [group[0].id, group]))
    const kept = new Set(keys)
    return [
      ...groups.value.filter(group => !kept.has(group[0].id)),
      ...keys.filter(key => by_key.has(key)).map(key => by_key.get(key))
    ]
  })

  /** @param {string} id */
  const key_of = id =>
    ordered.value.find(group => group.some(poster => poster.id === id))?.[0].id

  /**
   * @param {string} id
   * @param {DragEvent} event
   */
  const on_drag_start = (id, event) => {
    dragging.value = id
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  /**
   * The wall makes room under the pointer while a poster is dragged, so
   * the drop lands where the gap shows.
   * @param {string} id
   */
  const on_drag_over = id => {
    if (performance.now() < settled_at) return
    const from = key_of(dragging.value)
    const to = key_of(id)
    if (!from || !to || to === hovered) return
    hovered = to
    if (from === to) return
    const keys = ordered.value.map(group => group[0].id)
    const next = keys.filter(key => key !== from)
    const at = next.indexOf(to) + (keys.indexOf(from) < keys.indexOf(to))
    next.splice(at, 0, from)
    preview.value = next
    settled_at = performance.now() + SETTLE
  }

  const on_drop = () => {
    if (preview.value) order.value = preview.value
    on_drag_end()
  }

  const on_drag_end = () => {
    hovered = ''
    settled_at = 0
    dragging.value = ''
    preview.value = null
  }

  const gap = ref(0)

  const lanes = computed(() => {
    const min =
      typeof window !== 'undefined' && innerWidth >= LARGE_BEGINS
        ? MIN_LANE_WIDTH_LARGE
        : MIN_LANE_WIDTH
    return Math.max(
      1,
      Math.floor((width.value + gap.value) / (min + gap.value))
    )
  })

  const lane_width = computed(
    () => (width.value - gap.value * (lanes.value - 1)) / lanes.value
  )

  /**
   * Every poster gets the same area, so no shape looks more important; a
   * 4:3 landscape poster fills the lane.
   * @param {number} ratio height over width
   */
  const opened = ref('')
  const unstacked = ref(/** @type {Set<string>} */ (new Set()))

  /**
   * A click on a stack opens its thought all the way: every poster at the
   * full column width.
   * @param {{ poster: { id: string }, stack?: number }} place
   * @param {Event} event
   */
  /**
   * Shift-click on an opened thought stacks it again.
   * @param {{ poster: { id: string }, stack?: number, from?: string }} place
   * @param {MouseEvent} event
   */
  const close_stack = (place, event) => {
    event.stopPropagation()
    event.preventDefault()
    const next = new Set(unstacked.value)
    next.delete(/** @type {string} */ (place.from))
    unstacked.value = next
  }

  /**
   * @param {any} place
   * @param {MouseEvent} event
   */
  const on_place_click = (place, event) => {
    if (place.stack) open_stack(place, event)
    else if (place.from && event.shiftKey) close_stack(place, event)
    else open_paired(place, event)
  }

  const open_stack = (place, event) => {
    if (!place.stack) return
    event.stopPropagation()
    event.preventDefault()
    unstacked.value = new Set([...unstacked.value, place.poster.id])
  }

  /**
   * A click on a paired poster opens it to the full column and goes no
   * further, so its menu waits for the next click.
   * @param {{ poster: { id: string }, paired?: boolean }} place
   * @param {Event} event
   */
  const open_paired = (place, event) => {
    if (!place.paired) return
    event.stopPropagation()
    const { id } = place.poster
    const before = place.top - scroll_top.value
    opened.value = id
    const after = layout.value.places.find(p => p.poster.id === id)
    if (after) scrollBy({ top: after.top - scroll_top.value - before })
  }

  const size_of = ratio => {
    const area = lane_width.value ** 2 * FULL_LANE_RATIO
    const width = Math.min(lane_width.value, Math.sqrt(area / ratio))
    return { width, height: width * ratio }
  }

  /**
   * @param {{ id: string }} poster
   * @param {number} lane
   * @param {number[]} bottoms
   * @param {boolean} [full] fill the column width at the poster's own shape
   */
  const place = (poster, lane, bottoms, full = false) => {
    const ratio = ratios.value.get(poster.id) ?? ASPECT
    const { width, height } =
      full || poster.id === opened.value
        ? { width: lane_width.value, height: lane_width.value * ratio }
        : size_of(ratio)
    const top = bottoms[lane]
    bottoms[lane] = top + height + gap.value
    const left =
      lane * (lane_width.value + gap.value) + (lane_width.value - width) / 2
    return { poster, lane, top, left, width, height }
  }

  /** @param {{ id: string }} poster */
  const is_tall = poster => (ratios.value.get(poster.id) ?? ASPECT) > TALL

  /**
   * @param {number[]} bottoms
   */
  const shortest = bottoms => {
    let lane = 0
    for (let i = 1; i < bottoms.length; i++)
      if (bottoms[i] < bottoms[lane]) lane = i
    return lane
  }

  /**
   * Two tall posters side by side in one lane, each half its width.
   * @param {{ id: string }[]} pair
   * @param {number} lane
   * @param {number[]} bottoms
   */
  const place_pair = (pair, lane, bottoms) => {
    const width = (lane_width.value - gap.value) / 2
    const top = bottoms[lane]
    const placed = pair.map((poster, i) => ({
      poster,
      lane,
      top,
      left: lane * (lane_width.value + gap.value) + i * (width + gap.value),
      width,
      height: width * (ratios.value.get(poster.id) ?? ASPECT),
      paired: true
    }))
    bottoms[lane] = top + Math.max(...placed.map(p => p.height)) + gap.value
    return placed
  }

  /**
   * @param {number[]} bottoms
   * @param {{ id: string }[]} [all]
   */
  const in_pairs = (bottoms, all = ordered.value.flat()) => {
    const places = []
    for (let i = 0; i < all.length; i++) {
      const lane = shortest(bottoms)
      const next = all[i + 1]
      const pairs =
        next &&
        is_tall(all[i]) &&
        is_tall(next) &&
        ![all[i].id, next.id].includes(opened.value)
      if (pairs) {
        places.push(...place_pair([all[i], next], lane, bottoms))
        i++
      } else places.push(place(all[i], lane, bottoms, is_tall(all[i])))
    }
    return places
  }

  /** @param {number[]} bottoms */
  const in_stacks = bottoms => {
    const stacks = new Map()
    const opened_from = new Map()
    const all = ordered.value.flatMap(group => {
      const [top] = group
      if (group.length < 2) return group
      if (unstacked.value.has(top.id)) {
        for (const poster of group) opened_from.set(poster.id, top.id)
        return group
      }
      stacks.set(top.id, group)
      return [top]
    })
    return in_pairs(bottoms, all).map(place => {
      const group = stacks.get(place.poster.id)
      if (group) return { ...place, stack: group.length, group }
      const from = opened_from.get(place.poster.id)
      return from ? { ...place, from } : place
    })
  }

  const layout = computed(() => {
    const bottoms = Array.from({ length: lanes.value }, () => 0)
    const places = in_stacks(bottoms)
    return { places, height: Math.max(0, ...bottoms) }
  })

  const drawn = computed(() => {
    const from = scroll_top.value - wall_top.value - OVERSCROLL
    const to = from + view_height.value + OVERSCROLL * 2
    return layout.value.places.filter(
      place => place.top + place.height > from && place.top < to
    )
  })

  const read_gap = () => {
    const root = getComputedStyle(document.documentElement)
    const base_line =
      parseFloat(root.getPropertyValue('--base-line')) *
      parseFloat(root.fontSize)
    gap.value = (base_line || 0) / GAPS_PER_BASE_LINE
  }

  const wall_size = new ResizeObserver(() => read_page())

  const read_page = () => {
    read_gap()
    const wall = wall_ref.value
    if (!wall) return
    width.value = wall.clientWidth || DEFAULT_WIDTH
    wall_top.value = wall.getBoundingClientRect().top + scrollY
    scroll_top.value = scrollY
    view_height.value = innerHeight
  }

  const on_scroll = () => {
    scroll_top.value = scrollY
  }

  const resized = new ResizeObserver(entries => {
    let changed = false
    const next = new Map(ratios.value)
    for (const entry of entries) {
      const id = /** @type {HTMLElement | null} */ (
        entry.target.closest('[data-poster]')
      )?.dataset.poster
      const box = entry.borderBoxSize?.[0]
      if (!id || !box?.blockSize || !box.inlineSize) continue
      if (entry.target.querySelector(`svg[viewBox="${UNLOADED}"]`)) continue
      const ratio = box.blockSize / box.inlineSize
      const known = next.get(id)
      if (known && Math.abs(known - ratio) < SAME_RATIO) continue
      next.set(id, ratio)
      changed = true
    }
    if (changed) ratios.value = next
  })

  const watched = new Set()
  /** @param {Element | null} element */
  const watch_size = element => {
    if (!element || watched.has(element)) return
    watched.add(element)
    resized.observe(element)
  }

  /**
   * A stack takes the shape of its first poster, read from that poster's
   * viewBox once it loads; its columns are cropped, so their size can't say.
   * @param {Element} split
   * @param {string} id
   */
  const read_split = (split, id) => {
    const box = split.firstElementChild
      ?.querySelector('svg[viewBox]')
      ?.getAttribute('viewBox')
    if (!id || !box || box === UNLOADED) return
    const [, , width, height] = box.split(' ').map(Number)
    if (!width || !height) return
    const ratio = height / width
    const known = ratios.value.get(id)
    if (known && Math.abs(known - ratio) < SAME_RATIO) return
    ratios.value = new Map(ratios.value).set(id, ratio)
  }

  const splits = new Map()
  /**
   * @param {Element | null} element
   * @param {string} id
   */
  const watch_split = (element, id) => {
    if (!element || splits.has(element)) return
    const observer = new MutationObserver(() => read_split(element, id))
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributeFilter: ['viewBox']
    })
    splits.set(element, observer)
    read_split(element, id)
  }

  watch(drawn, () => {
    for (const [element, observer] of splits)
      if (!element.isConnected) {
        observer.disconnect()
        splits.delete(element)
      }
    for (const element of watched)
      if (!element.isConnected) {
        resized.unobserve(element)
        watched.delete(element)
      }
  })

  mounted(() => {
    read_page()
    addEventListener('scroll', on_scroll, { passive: true })
    addEventListener('resize', read_page)
    wall_size.observe(/** @type {HTMLElement} */ (wall_ref.value))
  })

  before_unmount(() => {
    removeEventListener('scroll', on_scroll)
    removeEventListener('resize', read_page)
    resized.disconnect()
    for (const observer of splits.values()) observer.disconnect()
    wall_size.disconnect()
  })

  defineExpose({ layout, drawn, lanes })
</script>

<template>
  <section
    ref="wall_ref"
    data-poster-wall
    :data-opened="opened || order.length || dragging || undefined"
    :style="{ blockSize: `${layout.height}px` }">
    <div
      v-for="place in drawn"
      :key="place.poster.id"
      :data-poster="place.poster.id"
      :style="{
        insetBlockStart: `${place.top}px`,
        insetInlineStart: `${place.left}px`,
        inlineSize: `${place.width}px`
      }"
      :data-stack="place.stack"
      :data-dragging="dragging === place.poster.id || undefined"
      draggable="true"
      @dragstart="on_drag_start(place.poster.id, $event)"
      @dragend="on_drag_end"
      @dragover.prevent="on_drag_over(place.poster.id)"
      @drop.prevent="on_drop"
      @mousedown="place.from && $event.shiftKey && $event.preventDefault()"
      @click.capture="on_place_click(place, $event)">
      <div
        v-if="place.group"
        :ref="element => watch_split(element, place.poster.id)"
        data-split
        :style="{ blockSize: `${place.height}px` }">
        <div
          v-for="poster in place.group.slice(0, MAX_SLICES)"
          :key="poster.id">
          <slot :poster="poster" :paired="true" :stacked="true" />
        </div>
      </div>
      <div v-else :ref="watch_size">
        <slot :poster="place.poster" :paired="Boolean(place.paired)" />
      </div>
    </div>
  </section>
</template>

<style lang="stylus">
  section[data-poster-wall] {
    position: relative;
    &[data-opened] > div {
      transition-property: inset-block-start, inset-inline-start, inline-size;
      transition-duration: 0.3s;
      transition-timing-function: ease-out;
      @media (prefers-reduced-motion: reduce) {
        transition: none;
      }
    }
    & > div {
      position: absolute;
      &[data-dragging] {
        opacity: 0.5;
      }
      &[data-stack] {
        cursor: pointer;
        & > div[data-split] {
          & g[data-edges] {
            display: none;
          }
          display: flex;
          overflow: hidden;
          & > div {
            flex: 1;
            min-inline-size: 0;
            pointer-events: none;
            & figure,
            & figure svg {
              inline-size: 100%;
              block-size: 100%;
              margin: 0;
            }
          }
        }
      }
      & > div > * {
        margin: 0;
      }
      & figure:has([itemtype$='/VisualArtwork']):not([itemtype]),
      & figure svg[itemtype$='/VisualArtwork'],
      & figure:has([itemtype$='/VisualArtwork']) > svg[itemid] {
        min-height: 0;
        height: auto;
      }
    }
  }
</style>
