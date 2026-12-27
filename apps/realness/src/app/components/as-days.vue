<script setup>
  import icon from '@/components/icon'
  import { recent_date_first } from '@/utils/sorting'
  import {
    as_author,
    as_created_at,
    as_type,
    feed_slot_itemid
  } from '@/utils/itemid'
  import { id_as_day, as_day, is_today } from '@/utils/date'
  import { thoughts_for_author, thought_feed_slots } from '@/utils/thoughts'
  import { use_row_window } from '@/use/row-window'
  import {
    ref,
    computed,
    watch,
    onMounted as mounted,
    onBeforeUnmount as before_unmount,
    toRaw as to_raw
  } from 'vue'

  const props = defineProps({
    statements: {
      type: Array,
      required: false,
      default: () => []
    },
    posters: {
      type: Array,
      required: false,
      default: () => []
    },
    paginate: {
      type: Boolean,
      required: false,
      default: true
    },
    working: {
      type: Boolean,
      required: false,
      default: false
    },
    storytelling: {
      type: Boolean,
      required: false,
      default: false
    }
  })

  const days = ref(new Map())
  const section_ref = ref(/** @type {HTMLElement | null} */ (null))
  const columns = ref(1)
  const ESTIMATE_CARD_HEIGHT = 360
  const ESTIMATE_TEXT_HEIGHT = 140
  const ESTIMATE_HEADER_HEIGHT = 48
  const ESTIMATE_DEFAULT_WIDTH = 1024
  const BASE_LINE_REMS = 1.333
  const FALLBACK_BASE_LINE = 21.328
  const PAGE_WIDTH_LARGE_REMS = 32
  const MIN_CARD_WIDTH = 420
  const MIN_CARD_WIDTH_SMALL = 325
  const ROWS_PER_BAND = 2

  const sorted_days_entries = computed(() => [...days.value])
  const virtual = computed(
    () => props.paginate && !props.storytelling && !props.working
  )

  const number_of = value => {
    const number = parseFloat(value)
    return Number.isFinite(number) ? number : 0
  }

  const measure_columns = () => {
    if (typeof window === 'undefined') return
    const section = section_ref.value
    const root_size = number_of(
      getComputedStyle(document.documentElement).fontSize
    )
    const base = root_size ? root_size * BASE_LINE_REMS : FALLBACK_BASE_LINE
    const style = section ? getComputedStyle(section) : null
    const width = section
      ? section.clientWidth -
        number_of(style?.paddingLeft) -
        number_of(style?.paddingRight)
      : ESTIMATE_DEFAULT_WIDTH
    const min_width =
      window.innerWidth >= base * PAGE_WIDTH_LARGE_REMS
        ? MIN_CARD_WIDTH
        : MIN_CARD_WIDTH_SMALL
    columns.value = Math.max(1, Math.floor((width + base) / (min_width + base)))
  }

  const slot_is_poster = slot => {
    if (Array.isArray(slot)) return false
    const id = feed_slot_itemid(/** @type {any} */ (slot))
    return slot.type === 'posters' || as_type(id) === 'posters'
  }

  const day_has_poster = day => day.some(slot_is_poster)

  const feed_rows = computed(() => {
    const rows = []
    let text_days = []
    const flush = () => {
      if (!text_days.length) return
      rows.push({ key: text_days[0][0], days: text_days, poster: false })
      text_days = []
    }
    for (const entry of sorted_days_entries.value) {
      const [, day] = entry
      if (day_has_poster(day)) {
        flush()
        rows.push({ key: entry[0], days: [entry], poster: true })
        continue
      }
      text_days.push(entry)
      if (text_days.length >= columns.value * ROWS_PER_BAND) flush()
    }
    flush()
    return rows
  })

  const estimate_row = index => {
    const row = feed_rows.value[index]
    if (!row) return ESTIMATE_HEADER_HEIGHT
    if (row.poster) {
      const slots = row.days[0][1].length
      const rows = Math.max(1, Math.ceil(slots / columns.value))
      return ESTIMATE_HEADER_HEIGHT + rows * ESTIMATE_CARD_HEIGHT
    }
    let height = 0
    for (let i = 0; i < row.days.length; i += columns.value) {
      const chunk = row.days.slice(i, i + columns.value)
      let tallest = ESTIMATE_HEADER_HEIGHT
      for (const [, day] of chunk)
        tallest = Math.max(
          tallest,
          ESTIMATE_HEADER_HEIGHT + day.length * ESTIMATE_TEXT_HEIGHT
        )
      height += tallest
    }
    return height
  }

  const win = use_row_window(section_ref, {
    count: () => (virtual.value ? feed_rows.value.length : 0),
    estimate: estimate_row,
    page: true
  })

  const drawn_rows = computed(() => {
    const { start, end } = win.range.value
    return feed_rows.value
      .slice(start, end)
      .map((row, offset) => ({ row, index: start + offset }))
  })

  /**
   * Cheap signature so we refill when membership, order, or content changes,
   * without a deep watch over statements / posters (which costs
   * reactive traversal every tick). Ids alone are not enough: editing a
   * statement keeps its id, so a signature that ignores text never refills
   * days and the rendered thought stays stale until a reload. Statements are
   * short, so fold their content in as well.
   */
  const feed_source_signature = computed(() => {
    const statements = (props.statements ?? [])
      .map(s => `${s.id}${s.statement ?? ''}`)
      .join('\u001f')
    const ids = items => (items ?? []).map(item => item.id).join('\u001f')
    return [statements, (props.posters ?? []).length, ids(props.posters)].join(
      '|'
    )
  })

  const flattened_items = computed(() => {
    if (!props.storytelling) return []
    const items = []
    for (const [date, day] of sorted_days_entries.value)
      for (const item of day) {
        if (Array.isArray(item)) continue
        items.push({ item, date })
      }

    return items
  })

  /** @type {WeakMap<object, string>} */
  let thought_of_slot = new WeakMap()

  /**
   * A day's slots grouped into the thoughts that hold them, in feed order.
   * @param {unknown[]} day
   * @returns {Array<{ itemid: string, slots: unknown[] }>}
   */
  const thoughts_in = day => {
    /** @type {Array<{ itemid: string, slots: unknown[] }>} */
    const thoughts = []
    for (const slot of day) {
      const itemid =
        thought_of_slot.get(to_raw(/** @type {object} */ (slot))) ??
        feed_slot_itemid(/** @type {any} */ (slot))
      const last = thoughts.at(-1)
      if (last?.itemid === itemid) last.slots.push(slot)
      else thoughts.push({ itemid, slots: [slot] })
    }
    return thoughts
  }

  const thought_feed_slots_list = computed(() => {
    /** @type {unknown[]} */
    const slots = []
    thought_of_slot = new WeakMap()
    const ordered_authors = []
    const seen = new Set()
    const note_author = id => {
      if (seen.has(id)) return
      seen.add(id)
      ordered_authors.push(id)
    }
    if (props.statements)
      props.statements.forEach(s => note_author(as_author(s.id)))
    if (props.posters) props.posters.forEach(p => note_author(as_author(p.id)))
    for (const author_id of ordered_authors) {
      const items = [
        ...(props.statements ?? []).filter(s => as_author(s.id) === author_id),
        ...(props.posters ?? []).filter(p => as_author(p.id) === author_id)
      ]
      for (const th of thoughts_for_author(items))
        for (const slot of thought_feed_slots(th)) {
          thought_of_slot.set(
            to_raw(slot),
            `${th.author_id}/thoughts/${th.started_at}`
          )
          slots.push(slot)
        }
    }
    return slots
  })

  const refill_days = () => {
    const new_days = new Map()
    new_days[Symbol.iterator] = function* () {
      const page = [...this.entries()].sort(recent_date_first)
      yield* page
    }
    thought_feed_slots_list.value.forEach(slot => push_to_day(slot, new_days))
    for (const day_name of new_days.keys())
      sort_day_grouped_by_author(
        day_name,
        /** @type {unknown[]} */ (new_days.get(day_name))
      )
    days.value = new_days
  }

  /**
   * @param {unknown} item
   * @param {Map<string, unknown[]>} days_map
   */
  const push_to_day = (item, days_map) => {
    const day_name = Array.isArray(item)
      ? id_as_day(item[0].id)
      : id_as_day(/** @type {import('@/types').Item} */ (item).id)
    const existing = days_map.get(day_name)
    if (existing) existing.push(item)
    else days_map.set(day_name, [item])
  }

  /**
   * @param {import('@/types').Statements | import('@/types').Item} slot
   * @returns {number | null}
   */
  const slot_timestamp = slot => {
    const id = Array.isArray(slot) ? slot[0]?.id : slot.id
    if (!id) return null
    return as_created_at(id)
  }

  /**
   * Newest activity time for a feed slot (max over a statement train).
   * @param {import('@/types').Statements | import('@/types').Item} slot
   * @returns {number}
   */
  const slot_newest_timestamp = slot => {
    if (Array.isArray(slot)) {
      let max = 0
      for (const s of slot) {
        const t = as_created_at(s.id)
        if (t !== null && t !== undefined && t > max) max = t
      }
      return max
    }
    return as_created_at(slot.id) ?? 0
  }

  /**
   * @param {string} day_name
   * @param {unknown[]} day
   */
  const sort_day_grouped_by_author = (day_name, day) => {
    /** @type {Map<string, { slots: Array<import('@/types').Statements | import('@/types').Item> }>} */
    const by_author = new Map()
    for (const item of day) {
      const slot =
        /** @type {import('@/types').Statements | import('@/types').Item} */ (
          item
        )
      const id = Array.isArray(slot) ? slot[0]?.id : slot.id
      if (!id) continue
      const author = as_author(id)
      let bucket = by_author.get(author)
      if (!bucket) {
        bucket = { slots: [] }
        by_author.set(author, bucket)
      }
      bucket.slots.push(slot)
    }
    const author_group_anchor = bucket =>
      bucket.slots.reduce((min, slot) => {
        const t = slot_timestamp(slot)
        return t === null ? min : Math.min(min, t)
      }, Infinity)
    const ordered_authors = [...by_author.entries()].sort((a, b) => {
      const anc_a = author_group_anchor(a[1])
      const anc_b = author_group_anchor(b[1])
      const by_anchor = is_today(day_name) ? anc_b - anc_a : anc_a - anc_b
      if (by_anchor !== 0) return by_anchor
      return String(a[0]).localeCompare(String(b[0]))
    })
    day.length = 0
    for (const [, bucket] of ordered_authors) day.push(...bucket.slots)
    if (!is_today(day_name)) return
    /** @type {Map<string, unknown[]>} */
    const by_thought = new Map()
    for (const slot of day) {
      const key =
        thought_of_slot.get(to_raw(/** @type {object} */ (slot))) ??
        feed_slot_itemid(/** @type {any} */ (slot))
      by_thought.set(key, [...(by_thought.get(key) ?? []), slot])
    }
    const newest = slots =>
      Math.max(...slots.map(slot => slot_newest_timestamp(slot)))
    const by_newest = (a, b) =>
      slot_newest_timestamp(b) - slot_newest_timestamp(a)
    day.length = 0
    for (const slots of [...by_thought.values()].sort(
      (a, b) => newest(b) - newest(a)
    ))
      day.push(...slots.sort(by_newest))
  }

  watch(feed_source_signature, () => refill_days(), { immediate: true })

  mounted(() => {
    measure_columns()
    window.addEventListener('resize', measure_columns)
  })

  before_unmount(() => {
    if (typeof window !== 'undefined')
      window.removeEventListener('resize', measure_columns)
  })
</script>

<template>
  <section
    ref="section_ref"
    data-days
    :data-window="virtual ? '' : undefined"
    :style="
      virtual
        ? {
            '--rows-above': `${win.range.value.top}px`,
            '--rows-below': `${win.range.value.bottom}px`,
            '--feed-columns': columns
          }
        : undefined
    "
    :role="!working && !storytelling ? 'feed' : undefined">
    <header v-if="working"><icon name="working" /></header>
    <template v-else-if="storytelling">
      <article @focusin="$emit('focusin', $event)">
        <section
          v-for="({ item, date }, index) in flattened_items"
          :key="feed_slot_itemid(item)">
          <header v-if="!is_today(date)">
            <h4 role="heading" aria-level="2">{{ as_day(date) }}</h4>
          </header>
          <slot :day="[item]" :date="date" :thoughts="thoughts_in([item])" />
        </section>
      </article>
    </template>
    <template v-else>
      <template v-if="virtual">
        <div
          v-for="{ row, index } in drawn_rows"
          :key="row.key"
          data-band
          :data-poster="row.poster ? '' : undefined"
          :data-index="index">
          <article v-for="[date, day] in row.days" :key="date">
            <header v-if="!is_today(date)">
              <h4 role="heading" aria-level="2">{{ as_day(date) }}</h4>
            </header>
            <slot :day="day" :date="date" :thoughts="thoughts_in(day)" />
          </article>
        </div>
      </template>
      <template v-else>
        <article v-for="[date, day] in sorted_days_entries" :key="date">
          <header v-if="!is_today(date)">
            <h4 role="heading" aria-level="2">{{ as_day(date) }}</h4>
          </header>
          <slot :day="day" :date="date" :thoughts="thoughts_in(day)" />
        </article>
      </template>
    </template>
  </section>
</template>

<style lang="stylus">
  section[data-page][data-storytelling] section[data-days] {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0;
    gap: 0;
    min-height: 100vh;
    & > header {
      display: none;
    }
    & > article {
      container-type: inline-size;
      container-name: storytelling;
      display: flex;
      overflow-x: auto;
      overflow-y: hidden;
      gap: base-line;
      scroll-behavior: smooth;
      height: 100vh;
      min-height: 100vh;
      align-items: center;
      justify-content: safe center;
      flex: 1;
      & > section {
        & > section[data-thought-group] {
          display: contents;
          & > header {
            display: none;
          }
        }
        height: 100vh;
        min-height: 100vh;
        flex-shrink: 0;
        min-width: var(--storytelling-slide-width);
        max-width: var(--storytelling-slide-width);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        position: relative;
        & > header {
          position: absolute;
          top: base-line;
          left: base-line;
          z-index: 6;
          & > h4 {
            color: var(--accent);
            text-shadow: 0 0 2px var(--graphite);
          }
        }
        & > section > article,
        & > section > figure {
          width: 100%;
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        & > section > figure {
          animation: none;
        }
      }
    }
  }
  section[data-days] {
    padding: 0 base-line;
    margin-bottom: base-line * 2;
    container-type: inline-size;
    container-name: feed-days;
    & > header > svg[data-icon='working'] {
      margin-top: base-line * 2;
    }
    &[role='feed'] {
      display: flex;
      flex-direction: column;
      gap: base-line;
      @media (min-width: pad-begins) {
        & > article:not(:has(figure)),
        & [data-band] > article:not(:has(figure)),
        & > article:not(:has(figure)) > section[data-thought-group],
        & [data-band] > article:not(:has(figure)) > section[data-thought-group] {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      &[data-window] {
        gap: 0;
        &::before,
        &::after {
          content: '';
          flex-shrink: 0;
        }
        &::before {
          block-size: var(--rows-above, 0);
        }
        &::after {
          block-size: var(--rows-below, 0);
        }
        & > [data-band] {
          display: grid;
          grid-template-columns: repeat(var(--feed-columns, 1), minmax(0, 1fr));
          column-gap: base-line;
          row-gap: base-line;
          padding-block-start: base-line;
        }
        & > [data-band][data-index='0'] {
          padding-block-start: 0;
        }
        & > [data-band][data-poster] {
          display: block;
        }
      }
      & > article,
      & [data-band] > article {
        min-width: 0;
        standard-grid: hi;
        &:has(> section[data-thought-group]) {
          display: flex;
          flex-direction: column;
          gap: base-line * 2;
        }

        & > header {
          @media (min-width: pad-begins) {
            grid-column: 1 / -1;
          }
        }
        @media (min-width: page-width-4k) {
          &:not(:has(> section[data-thought-group])) {
            grid-template-columns: repeat(auto-fit, minmax(poster-wide-min, 1fr));
          }
        }
        &:focus {
          outline: none;
        }
        & > header > h4 {
          margin-top: 0;
        }
        & > section[data-thought-group] {
          standard-grid: hi;
          & > header {
            grid-column: 1 / -1;
            & > time {
              color: var(--accent);
            }
          }
          @media (min-width: page-width-4k) {
            grid-template-columns: repeat(auto-fit, minmax(poster-wide-min, 1fr));
          }
        }
        @media (min-width: page-width) {
          &:has(> figure):not(:has(> figure:nth-of-type(2))) > figure,
          & > section:has(> figure:only-of-type) > figure {
            grid-column: 1 / -1;
            justify-self: center;
            inline-size: s('min(calc(66.66% - %s), calc((100dvh - %s) * 9 / 16))', base-line / 2, base-line * 2);
          }
        }
      }
    }
  }
</style>
