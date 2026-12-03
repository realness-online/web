<template>
  <article
    itemscope
    itemtype="https://schema.org/CollectionPage"
    aria-label="Plans">
    <header>
      <nav v-if="areas.length" aria-label="Plans by area">
        <button
          type="button"
          data-area=""
          :aria-pressed="String(chosen === '')"
          @click="choose('')">
          All
        </button>
        <button
          v-for="area in areas"
          :key="area"
          type="button"
          :data-area="area"
          :aria-pressed="String(chosen === area)"
          @click="choose(area)">
          {{ area }}
        </button>
      </nav>
      <fieldset v-if="plans.length" aria-label="View">
        <label>
          Show
          <select
            :value="chosen_state"
            @change="choose_state($event.target.value)">
            <option
              v-for="state in states"
              :key="state.value"
              :value="state.value">
              {{ state.label }}
            </option>
          </select>
        </label>
        <label>
          Sort
          <select
            :value="by_created ? 'created' : ''"
            @change="sort_by($event.target.value)">
            <option value="">Last edited</option>
            <option value="created">Newest</option>
          </select>
        </label>
        <label v-if="plans.some(plan => plan.archived)">
          <input
            type="checkbox"
            :checked="show_archived"
            @change="toggle_archived" />
          Archived
        </label>
      </fieldset>
    </header>
    <p v-if="error" role="status">{{ error }}</p>
    <p v-else-if="loading" role="status" aria-label="Loading">
      <icon name="working" />
    </p>
    <section v-else-if="plans.length" ref="body" itemprop="hasPart">
      <PlanCover
        v-for="plan in ordered"
        :key="plan.itemid"
        :plan="plan"
        :hidden="!keeps(plan)" />
    </section>
    <p v-else role="status">No plans yet.</p>
  </article>
</template>

<script setup>
  import icon from '@/components/icon'
  import {
    computed,
    inject,
    nextTick as next_tick,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    ref
  } from 'vue'
  import PlanCover from '@/components/plan/as-cover.vue'
  import {
    draw_diagrams,
    hide_until_drawn,
    reveal_diagrams
  } from '@/utils/diagrams'
  import { settled_token } from '@/utils/settled-user'
  import { read_plans } from '@/utils/vault-items'
  import { watch_vault } from '@/utils/vault-events'
  import '@/style/mermaid.css'
  import '#root/tools/publish/renderer/static/scripts/diagrams.css'
  import '#root/tools/publish/renderer/static/plans.css'

  const body = ref(null)

  const plans = ref([])
  const error = ref('')
  const loading = ref(true)
  const params = new URLSearchParams(location.search)
  const chosen = ref(params.get('area') ?? '')
  const chosen_state = ref(params.get('state') ?? '')
  const show_archived = ref(params.has('archived'))
  const by_created = ref(params.has('created'))

  /** Last edited first, as sync sends them, or newest first. */
  const ordered = computed(() =>
    by_created.value
      ? plans.value.toSorted((a, b) => b.created.localeCompare(a.created))
      : plans.value
  )

  const areas = computed(() =>
    [
      ...new Set(
        plans.value
          .filter(plan => Boolean(plan.archived) === show_archived.value)
          .map(plan => plan.area)
      )
    ].sort()
  )
  /** A plan close to done has more behind it than ahead, but work left. */
  const CLOSE_SHARE = 0.75
  /** Enough nodes that the plan carries a lot of work. */
  const MANY_NODES = 10

  const total_of = plan => plan.nodes.open + plan.nodes.done
  const share_done = plan =>
    total_of(plan) ? plan.nodes.done / total_of(plan) : 0

  const states = [
    { value: '', label: 'All' },
    { value: 'none', label: 'No nodes' },
    { value: 'close', label: 'Close to done' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'many', label: 'Many nodes' },
    { value: 'scouts', label: 'Scouts' },
    { value: 'actors', label: 'On actors' }
  ]

  const in_state = (plan, state) => {
    if (!state) return true
    if (state === 'none') return total_of(plan) === 0
    if (state === 'close')
      return plan.nodes.open > 0 && share_done(plan) >= CLOSE_SHARE
    if (state === 'blocked') return plan.nodes.blocked.length > 0
    if (state === 'scouts') return plan.scout === true
    if (state === 'actors') return Boolean(plan.actor)
    return total_of(plan) >= MANY_NODES
  }

  const keeps = plan =>
    Boolean(plan.archived) === show_archived.value &&
    (!chosen.value || plan.area === chosen.value) &&
    in_state(plan, chosen_state.value)

  /** The old index filters in place; the address still names both filters. */
  const write_filters = () => {
    const params = new URLSearchParams()
    if (chosen.value) params.set('area', chosen.value)
    if (chosen_state.value) params.set('state', chosen_state.value)
    if (show_archived.value) params.set('archived', '')
    if (by_created.value) params.set('created', '')
    const query = params.toString()
    history.replaceState(
      history.state,
      '',
      location.pathname + (query ? `?${query}` : '')
    )
  }

  const choose = area => {
    chosen.value = area
    write_filters()
  }

  const choose_state = state => {
    chosen_state.value = state
    write_filters()
  }

  const sort_by = value => {
    by_created.value = value === 'created'
    write_filters()
  }

  const toggle_archived = () => {
    show_archived.value = !show_archived.value
    if (!areas.value.includes(chosen.value)) chosen.value = ''
    write_filters()
  }

  const token_for = settled_token

  const set_working = inject('set_working', () => {})

  let loads = 0

  const load = async () => {
    const run = ++loads
    const steps = [['start', performance.now()]]
    const step = name => steps.push([name, performance.now()])
    set_working(true)
    const response = await token_for()
      .then(token => {
        step('token')
        return fetch('/v1/vault/projects', {
          headers: token ? { authorization: `Bearer ${token}` } : {}
        })
      })
      .finally(() => set_working(false))
    step('response')
    loading.value = false
    if (!response.ok) {
      error.value = 'Your plans could not load.'
      reveal_diagrams()
      return
    }
    const text = await response.text()
    step('body')
    plans.value = read_plans(text)
    step('parsed')
    if (!plans.value.length) {
      reveal_diagrams()
      return
    }
    hide_until_drawn()
    await next_tick()
    step('rendered')
    await draw_diagrams(body.value)
    step('drawn')
    reveal_diagrams()
    step('shown')
    const rows = steps.map(([name, at], index) => ({
      load: run,
      step: name,
      since_page_open: Math.round(at),
      took: index ? Math.round(at - steps[index - 1][1]) : 0
    }))
    globalThis.vault_loads = [...(globalThis.vault_loads ?? []), ...rows]
  }

  let stop_watching = () => {}

  on_mounted(async () => {
    await load()
    stop_watching = await watch_vault(() => load(), token_for)
  })
  on_unmounted(() => stop_watching())
</script>

<style lang="stylus">
  article[itemtype$='/CollectionPage'] {
    max-inline-size: 72rem;
    margin-inline: auto;
    padding-inline: var(--base-line);

    > header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      padding-block: calc(var(--base-line) * 0.5);

      nav {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: calc(var(--base-line) * 0.5);
        margin: calc(var(--base-line) * 0.5) 0 0;
        max-inline-size: none;
        padding: 0;
        font-size: 0.75rem;

        a {
          color: var(--accent);
          text-decoration: none;

          &:hover {
            color: var(--emphasis);
          }
        }

        button {
          font: inherit;
          color: inherit;
          background: none;
          border: 1px solid currentColor;
          border-radius: 999px;
          padding: 0.15em 0.7em;
          cursor: pointer;
          opacity: 0.6;

          &[aria-pressed='true'] {
            opacity: 1;
            background: var(--text);
            color: var(--surface);
          }
        }
      }

      fieldset {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--base-line);
        margin: calc(var(--base-line) * 0.5) 0 0;
        padding: 0;
        border: none;
        font-size: 0.75rem;

        label {
          display: flex;
          align-items: center;
          gap: 0.4em;
        }

        select {
          font: inherit;
          color: inherit;
        }
      }
    }

    > p[role='status'] {
      padding-block: calc(var(--base-line) * 3);
      text-align: center;
      &[aria-label='Loading'] {
        display: grid;
        max-inline-size: none;
        place-items: center;
        min-block-size: 60vh;
      }
    }

    > section {
      padding-block: calc(var(--base-line) * 2);
      standard-grid: hi;

      > article {
        display: grid;
        align-content: start;
        min-inline-size: 0;

        &[hidden] {
          display: none;
        }

        > figure > figcaption h3 {
          text-transform: capitalize;
        }

        > dl[aria-label='Nodes'] {
          display: flex;
          flex-wrap: wrap;
          gap: calc(var(--base-line) * 0.5);
          margin: 0;
          color: var(--muted-text);
          font-size: 0.6875rem;
          font-weight: 700;
          letter-spacing: 0.04em;
          opacity: 0.45;
          text-transform: uppercase;

          dt {
            display: none;
          }

          dd {
            margin: 0;
          }
        }
      }
    }
  }
</style>
