<template>
  <article
    ref="page_root"
    itemscope
    itemtype="https://schema.org/CollectionPage"
    aria-label="Plans"
    @touchstart.passive="on_swipe_start"
    @touchend.passive="on_swipe_end">
    <header aria-label="Plan navigation">
      <nav
        v-if="areas.length && view !== 'dashboard'"
        aria-label="Plans by area">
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
      <plan-view :view="view" @choose="set_view" />
      <fieldset v-if="plans.length && view !== 'dashboard'" aria-label="View">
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
        <label>
          Whose
          <select :value="whose" @change="choose_whose($event.target.value)">
            <option value="">All</option>
            <option value="mine">Mine</option>
            <option value="commons">Commons</option>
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
    <template v-if="view === 'dashboard'">
      <Dashboard :reload="dashboard_reload" />
    </template>
    <template v-else>
      <p v-if="error" role="status">{{ error }}</p>
      <p v-else-if="loading" role="status" aria-label="Loading">
        <icon name="working" />
      </p>
      <section v-else-if="plans.length" itemprop="hasPart">
        <PlanCover
          v-for="group in groups"
          :key="group.plan.path"
          :plan="group.plan"
          :nested="group.nested.filter(keeps)"
          :running="running.has(group.plan.actor)"
          :story="story"
          :hidden="!keeps(group.plan) && !group.nested.some(keeps)" />
      </section>
      <p v-else role="status">No projects yet.</p>
    </template>
  </article>
</template>

<script setup>
  import { plan_groups } from '#root/lib/plan-groups.js'
  import icon from '@/components/icon'
  import {
    computed,
    inject,
    nextTick as next_tick,
    onMounted as on_mounted,
    onUnmounted as on_unmounted,
    provide,
    ref
  } from 'vue'
  import PlanView from '@/components/plan/plan-view.vue'
  import Dashboard from '@/views/Dashboard.vue'
  import { plan_view } from '@/utils/preference'
  import PlanCover from '@/components/plan/as-cover.vue'
  import {
    draw_diagrams,
    hide_until_drawn,
    reveal_diagrams,
    reveal_when_drawn
  } from '@/utils/diagrams'
  import { HTTP } from '#root/lib/http.js'
  import { gate_api } from '@/utils/gate'
  import { settled_token, settled_user } from '@/utils/settled-user'
  import { in_filter, plan_filters } from '@/utils/plan-filters'
  import { read_plans } from '@/utils/vault-items'
  import { watch_vault } from '@/utils/vault-events'
  import '@/style/mermaid.css'
  import '#root/tools/publish/renderer/static/scripts/diagrams.css'
  import '#root/tools/publish/renderer/static/plans.css'

  const page_root = ref(null)
  const plans = ref([])
  /** p1: ids of the person's actors that are running now. */
  const running = ref(new Set())
  const error = ref('')
  const loading = ref(true)
  const params = new URLSearchParams(location.search)
  const chosen = ref(params.get('area') ?? '')
  const chosen_state = ref(params.get('state') ?? '')
  const show_archived = ref(params.has('archived'))
  const by_created = ref(params.has('created'))
  const whose = ref(params.get('whose') ?? '')
  const initial_view = () => {
    if (params.has('dashboard')) return 'dashboard'
    if (params.has('story')) return 'story'
    if (params.has('work')) return 'work'
    return plan_view.value
  }
  const view = ref(initial_view())
  const dashboard_reload = ref(0)
  const story = computed(() => view.value === 'story')

  /** Last edited first, as sync sends them, or newest first. */
  const ordered = computed(() =>
    by_created.value
      ? plans.value.toSorted((a, b) => b.created.localeCompare(a.created))
      : plans.value
  )

  /** Plans inside a project folder stay on the project's root card. */
  const groups = computed(() =>
    plan_groups(ordered.value, plan => plan.path).map(({ plan, nested }) => ({
      plan,
      nested: nested.toSorted((a, b) => a.title.localeCompare(b.title))
    }))
  )

  const areas = computed(() =>
    plan_filters(
      plans.value.filter(plan => Boolean(plan.archived) === show_archived.value)
    )
  )
  /** A plan close to done has more behind it than ahead, but work left. */
  const CLOSE_SHARE = 0.75
  /** Enough nodes that the plan carries a lot of work. */
  const MANY_NODES = 10
  /** A plan with work left and no edit for this long is cooling off. */
  const COOLING_DAYS = 14
  const DAY_MS = 86_400_000

  const total_of = plan => plan.nodes.open + plan.nodes.done
  const share_done = plan =>
    total_of(plan) ? plan.nodes.done / total_of(plan) : 0

  const states = [
    { value: '', label: 'All' },
    { value: 'none', label: 'Unplanned' },
    { value: 'close', label: 'Close to done' },
    { value: 'working', label: 'Working' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'cooling', label: 'Cooling off' },
    { value: 'many', label: 'Many nodes' },
    { value: 'ongoing', label: 'Ongoing' },
    { value: 'scouts', label: 'Scouts' },
    { value: 'actors', label: 'On actors' }
  ]

  const in_state = (plan, state) => {
    if (!state) return true
    if (state === 'none') return total_of(plan) === 0
    if (state === 'close')
      return plan.nodes.open > 0 && share_done(plan) >= CLOSE_SHARE
    if (state === 'working') return plan.nodes.active.length > 0
    if (state === 'blocked') return plan.nodes.blocked.length > 0
    if (state === 'cooling')
      return (
        plan.nodes.open > 0 &&
        Boolean(plan.updated) &&
        Date.now() - Date.parse(plan.updated) >= COOLING_DAYS * DAY_MS
      )
    if (state === 'ongoing') return plan.ongoing === true
    if (state === 'scouts') return plan.scout === true
    if (state === 'actors') return Boolean(plan.actor)
    return total_of(plan) >= MANY_NODES
  }

  const keeps = plan =>
    (!chosen_state.value || Boolean(plan.itemid)) &&
    Boolean(plan.archived) === show_archived.value &&
    in_filter(plan, chosen.value) &&
    in_state(plan, chosen_state.value) &&
    in_whose(plan, whose.value)

  const in_whose = (plan, value) => {
    if (value === 'mine') return plan.source === 'mine'
    if (value === 'commons') return plan.commons
    return true
  }

  /** The old index filters in place; the address still names both filters. */
  const write_filters = () => {
    const params = new URLSearchParams()
    if (chosen.value) params.set('area', chosen.value)
    if (chosen_state.value) params.set('state', chosen_state.value)
    if (show_archived.value) params.set('archived', '')
    if (by_created.value) params.set('created', '')
    if (whose.value) params.set('whose', whose.value)
    if (view.value === 'story') params.set('story', '')
    if (view.value === 'dashboard') params.set('dashboard', '')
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
    if (state) fill_all()
  }

  const sort_by = value => {
    by_created.value = value === 'created'
    write_filters()
    if (by_created.value) fill_all()
  }

  const choose_whose = value => {
    whose.value = value
    write_filters()
  }

  const first_card = () => {
    const selector =
      view.value === 'dashboard'
        ? 'article[aria-label="Dashboard"] article'
        : "section[itemprop='hasPart'] > article"
    return [...(page_root.value?.querySelectorAll(selector) ?? [])].find(
      card =>
        !card.hidden &&
        !card.closest('[hidden]') &&
        card.querySelector('a[href^="/vault/"]')
    )
  }

  const open_card_on_enter = event => {
    if (event.key !== 'Enter') return false
    const { target } = event
    const card =
      target instanceof Element
        ? target.closest('article[tabindex="-1"]')
        : null
    if (!card || target !== card) return false
    const link = card.querySelector('a[href^="/vault/"]')
    if (!link) return false
    event.preventDefault()
    link.click()
    return true
  }

  const start_at_card = event => {
    if (event.key !== 'Tab' || event.shiftKey) return false
    const active = document.activeElement
    const starting =
      !active ||
      active === document.body ||
      active === document.documentElement ||
      active.matches?.('textarea[name="message"]') ||
      Boolean(active.closest?.('fieldset[aria-label="Plan view"]'))
    if (!starting) return false
    const card = first_card()
    if (!card) return false
    event.preventDefault()
    card.setAttribute('tabindex', '-1')
    card.focus()
    return true
  }

  const views = ['dashboard', 'work', 'story']
  const SWIPE_MIN = 48
  const SWIPE_SLOPE = 1.5
  const SWIPE_IGNORE =
    'input, textarea, select, [contenteditable="true"], dialog, menu[data-preferences-menu]'

  const turn_view = by => {
    const at = views.indexOf(view.value)
    set_view(views[(at + by + views.length) % views.length])
  }

  /** A horizontal swipe turns the view slider, like the arrow keys. */
  let swipe_from = null
  const on_swipe_start = event => {
    const touch = event.touches?.[0]
    const { target } = event
    if (
      !touch ||
      event.touches.length > 1 ||
      (target instanceof Element && target.closest(SWIPE_IGNORE))
    ) {
      swipe_from = null
      return
    }
    swipe_from = { x: touch.clientX, y: touch.clientY }
  }
  const on_swipe_end = event => {
    if (!swipe_from) return
    const start = swipe_from
    swipe_from = null
    const touch = event.changedTouches?.[0]
    if (!touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) <= Math.abs(dy) * SWIPE_SLOPE)
      return
    turn_view(dx < 0 ? 1 : -1)
  }

  const on_arrow_key = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const { target } = event
    const empty_chat =
      target?.tagName === 'TEXTAREA' &&
      target.name === 'message' &&
      target.value === ''
    const typing =
      target instanceof Element &&
      !empty_chat &&
      target.closest(
        'input, textarea, [contenteditable="true"], [data-terminal], canvas'
      )
    if (
      typing ||
      target?.closest?.('dialog[open], menu[data-preferences-menu]')
    )
      return
    if (document.querySelector('dialog[open]')) return
    event.preventDefault()
    turn_view(event.key === 'ArrowRight' ? 1 : -1)
  }

  /** Arrow keys switch the view; Tab starts at the first visible card. */
  const on_page_key = event => {
    if (event.defaultPrevented) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const { target } = event
    const field =
      target instanceof Element &&
      target.closest(
        'input, textarea, select, [contenteditable="true"], dialog, menu[data-preferences-menu]'
      )
    const chat_tab =
      event.key === 'Tab' &&
      !event.shiftKey &&
      target instanceof Element &&
      target.matches('textarea[name="message"]')
    if (field && !chat_tab) return
    if (document.querySelector('dialog[open]')) return
    if (open_card_on_enter(event)) return
    start_at_card(event)
  }

  const set_view = async value => {
    if (view.value === value) return
    view.value = value
    plan_view.value = value
    write_filters()
    if (value === 'dashboard') return
    const loading_plans = !loaded
    if (loading_plans) {
      loading.value = true
      await load()
    }
    if (story.value) return
    if (!loading_plans) {
      await next_tick()
      await Promise.all([...covers.values()].map(draw_diagrams))
    }
  }

  const toggle_archived = () => {
    show_archived.value = !show_archived.value
    if (!areas.value.includes(chosen.value)) chosen.value = ''
    write_filters()
  }

  const token_for = settled_token

  const set_working = inject('set_working', () => {})

  /** How many plans fill at the same time when a filter needs them all. */
  const FILL_AT_ONCE = 16

  /** Plan cards on the page, by path, and the path of each card. */
  const covers = new Map()
  const paths = new WeakMap()
  /** Paths whose note was asked for since the list last changed them. */
  const asked = new Set()

  const headers = token => (token ? { authorization: `Bearer ${token}` } : {})

  /**
   * Read one listed plan's note and put its whole summary in its place. A
   * path that names no plan leaves the list.
   * @param {string} path
   */
  const fill = async path => {
    const listed = plans.value.find(plan => plan.path === path)
    if (!listed || asked.has(path)) return
    asked.add(path)
    if (listed.itemid) return await draw_diagrams(covers.get(path))
    const response = await fetch(
      `/v1/vault/plan?path=${encodeURIComponent(path)}`,
      { headers: headers(await token_for()) }
    )
    const text = response.ok ? await response.text() : ''
    const at = plans.value.findIndex(plan => plan.path === path)
    if (at === -1) return
    if (response.status === HTTP.NOT_FOUND)
      plans.value = plans.value.toSpliced(at, 1)
    if (!response.ok) return
    const [details] = read_plans(text)
    const { scout, updated, source, commons } = plans.value[at]
    plans.value = plans.value.with(at, {
      ...details,
      scout,
      updated,
      source,
      commons
    })
    await next_tick()
    await draw_diagrams(covers.get(path))
  }

  const fill_all = async () => {
    const waiting = plans.value
      .filter(plan => !plan.itemid)
      .map(plan => plan.path)
    for (let start = 0; start < waiting.length; start += FILL_AT_ONCE)
      // eslint-disable-next-line no-await-in-loop -- a few notes at a time
      await Promise.all(waiting.slice(start, start + FILL_AT_ONCE).map(fill))
  }

  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          entries => {
            for (const entry of entries)
              if (entry.isIntersecting) fill(paths.get(entry.target))
          },
          { rootMargin: '50% 0px' }
        )

  provide('plan_seen', (path, element) => {
    covers.set(path, element)
    paths.set(element, path)
    observer?.observe(element)
    return () => {
      observer?.unobserve(element)
      covers.delete(path)
    }
  })

  /**
   * The new listing, keeping each filled plan whose file has not changed.
   * @param {ReturnType<typeof read_plans>} listed
   */
  const merge = listed => {
    const known = new Map(plans.value.map(plan => [plan.path, plan]))
    const kept = listed.map(plan => {
      const before = known.get(plan.path)
      if (plan.itemid || !before?.itemid) return plan
      if (before.updated === plan.updated) return before
      asked.delete(plan.path)
      return plan
    })
    const refill = kept
      .filter(plan => !plan.itemid && known.get(plan.path)?.itemid)
      .map(plan => plan.path)
    return { kept, refill }
  }

  let loads = 0
  let loaded = false

  const load = async () => {
    const run = ++loads
    const steps = [['start', performance.now()]]
    const step = name => steps.push([name, performance.now()])
    set_working(true)
    const response = await token_for()
      .then(token => {
        step('token')
        return fetch('/v1/vault/projects', { headers: headers(token) })
      })
      .finally(() => set_working(false))
    step('response')
    loading.value = false
    loaded = true
    if (!response.ok) {
      error.value = 'Your projects could not load.'
      reveal_diagrams()
      return
    }
    const text = await response.text()
    step('body')
    const { kept, refill } = merge(read_plans(text))
    plans.value = kept
    step('parsed')
    await next_tick()
    step('rendered')
    reveal_when_drawn()
    step('shown')
    refill.forEach(fill)
    if (chosen_state.value || by_created.value) fill_all()
    read_running()
    const rows = steps.map(([name, at], index) => ({
      load: run,
      step: name,
      since_page_open: Math.round(at),
      took: index ? Math.round(at - steps[index - 1][1]) : 0
    }))
    globalThis.vault_loads = [...(globalThis.vault_loads ?? []), ...rows]
  }

  /** p1: read which actors run; a page that cannot ask marks none. */
  const read_running = async () => {
    if (!plans.value.some(plan => plan.actor)) return
    const user = await settled_user()
    if (!user) return
    try {
      const { actors } = await gate_api(user, '/v1/actors')
      running.value = new Set(
        actors.filter(actor => actor.state === 'running').map(actor => actor.id)
      )
    } catch {
      running.value = new Set()
    }
  }

  let stop_watching = () => {}

  on_mounted(async () => {
    window.addEventListener('keydown', on_arrow_key, true)
    window.addEventListener('keydown', on_page_key)
    hide_until_drawn()
    if (view.value === 'dashboard') {
      loading.value = false
      reveal_diagrams()
    } else await load()
    const refresh = () => {
      if (view.value === 'dashboard') {
        if (!loaded) dashboard_reload.value += 1
        return
      }
      load()
    }
    stop_watching = await watch_vault(refresh, token_for, {
      wake: refresh
    })
  })
  on_unmounted(() => {
    window.removeEventListener('keydown', on_arrow_key, true)
    window.removeEventListener('keydown', on_page_key)
    stop_watching()
    observer?.disconnect()
  })
</script>

<style lang="stylus">
  pre.mermaid:not([data-diagram='drawn']):not([data-diagram='failed']) {
    visibility: hidden;
  }

  html[data-diagrams='ready'] article[itemtype$='/CollectionPage'] {
    animation: vault-reveal var(--duration-subject, 0.3s)
      var(--ease-reveal, ease-out) both;
    @media (prefers-reduced-motion: reduce) {
      animation-duration: 0.01ms;
    }
  }

  @keyframes vault-reveal {
    from {
      opacity: 0;
      translate: 0 1rem;
    }
  }

  article[itemtype$='/CollectionPage'] {
    padding-inline: var(--base-line);

    > header {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      gap: calc(var(--base-line) * 0.5);
      margin-inline: calc(var(--base-line) * -1);
      padding: calc(var(--base-line) * 0.35) var(--base-line);
      border-block-end: 1px solid unquote('color-mix(in oklab, var(--muted-text) 35%, transparent)');
      background: var(--surface);

      @media (max-width: 48rem) {
        grid-template-columns: 1fr auto 1fr;
        row-gap: calc(var(--base-line) * 0.35);

        > nav,
        > fieldset[aria-label='View'] {
          grid-row: 2;
        }
      }

      > fieldset[aria-label='Plan view'] {
        grid-column: 2;
        justify-self: center;
      }

      > nav {
        grid-column: 1;
        grid-row: 1;
        justify-self: start;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: calc(var(--base-line) * 0.35);
        margin: 0;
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
          min-block-size: 24px;
          cursor: pointer;
          opacity: 0.6;

          &[aria-pressed='true'] {
            opacity: 1;
            background: var(--text);
            color: var(--surface);
          }
        }
      }

      > fieldset[aria-label='View'] {
        grid-column: 3;
        grid-row: 1;
        justify-self: end;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: calc(var(--base-line) * 0.5);
        margin: 0;
        padding: 0;
        border: none;
        font-size: 0.75rem;

        label {
          display: flex;
          align-items: center;
          gap: 0.4em;
        }

        select {
          appearance: none;
          field-sizing: content;
          min-block-size: 24px;
          font: inherit;
          color: inherit;
          background: none;
          border: 1px solid currentColor;
          border-radius: 999px;
          padding: 0.15em 0.9em;
          opacity: 0.8;
          cursor: pointer;
        }

        > label:has(> input[type='checkbox']) {
          min-block-size: 24px;
          box-sizing: border-box;
          border: 1px solid currentColor;
          border-radius: 999px;
          padding: 0.15em 0.9em;
          opacity: 0.6;
          cursor: pointer;

          > input {
            position: absolute;
            opacity: 0;
            pointer-events: none;
          }

          &:has(:checked) {
            opacity: 1;
            background: var(--text);
            color: var(--surface);
          }

          &:has(:focus-visible) {
            outline: 2px solid var(--accent);
            outline-offset: 2px;
          }
        }
      }

      @media (max-width: 40rem) {
        grid-template-columns: minmax(0, 1fr);
        padding-block-start: var(--base-line);

        > nav,
        > fieldset[aria-label='View'] {
          display: none;
        }

        > fieldset[aria-label='Plan view'] {
          grid-column: 1;
          grid-row: auto;
        }
      }
    }

    @media (max-width: 40rem) {
      article[aria-label='Dashboard'] > section {
        grid-template-columns: minmax(0, 1fr);
        padding-inline: 0;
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

      @media (min-width: grid-begins) {
        grid-template-columns: unquote('repeat(auto-fill, minmax(max(18rem, calc((100% - 3 * var(--base-line)) / 4)), 1fr))');

        :root[data-chat-open] & {
          grid-template-columns: unquote('repeat(auto-fill, minmax(max(18rem, calc((100% - 2 * var(--base-line)) / 3)), 1fr))');
        }
      }

      > article {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-content: start;
        min-inline-size: 0;

        > figure {
          min-inline-size: 0;
          overflow: hidden;
        }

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

          > div {
            display: flex;
            gap: 0.3em;
          }

          dd {
            margin: 0;
          }
        }
      }
    }
  }
</style>
