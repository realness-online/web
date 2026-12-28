<script setup>
  import AsConnectionFeedback from '@/components/chat/as-connection-feedback.vue'
  import { current_user } from '@/utils/serverless'
  import { synced } from '@/utils/storage-mode'
  import { page_start, save_start } from '@/terminal/cold-start.js'
  import { open_terminal, load_layout, save_layout } from '@/utils/gate'
  import { use_home_view } from '@/use/home-view'
  import { use_actor_startup } from '@/use/actor-startup'
  import { TERMINAL } from '#root/lib/terminal-states.js'
  import {
    create_startup_trace,
    startup_stages
  } from '#root/src/harness/startup.js'
  import {
    computed,
    inject,
    nextTick as next_tick,
    onBeforeUnmount as on_before_unmount,
    ref,
    watch
  } from 'vue'
  import wasm_url from '@/terminal/ghostty-vt.wasm?url'
  import {
    MAX_PANES,
    from_saved,
    places,
    remove_pane,
    sessions,
    split_at,
    toward
  } from '@/terminal/pane-tree.js'

  const props = defineProps({
    actor: { type: String, default: null },
    sleeping: { type: Boolean, default: false },
    finding: { type: Boolean, default: false },
    problem: { type: String, default: '' },
    progress: { type: Object, default: null }
  })
  const emit = defineEmits(['retry', 'wake'])
  const set_working = inject('set_working', () => {})

  const { view, shows, wide } = use_home_view()
  /** Split panes: each is its own shell session on the actor. null is the first. */
  const tree = ref(
    /** @type {import('@/terminal/pane-tree.js').Node} */ ({ session: null })
  )
  const panes = computed(() =>
    sessions(tree.value).map(session => ({ session }))
  )
  /** Each pane's box; panes stay one flat list so a split never remounts one. */
  const boxes = computed(() => places(tree.value))
  const EDGE = 100
  const place_style = session => {
    const { top, left, width, height } = boxes.value.get(session)
    const gap = (start, size) => (start + size < EDGE ? '1px' : '0px')
    return {
      top: `${top}%`,
      left: `${left}%`,
      width: `calc(${width}% - ${gap(left, width)})`,
      height: `calc(${height}% - ${gap(top, height)})`
    }
  }
  const stages = new Map()
  const terminals = new Map()
  const stage_ref = session => element => {
    if (element) stages.set(session, element)
    else stages.delete(session)
  }
  const focused = ref(null)
  const first_stage = () =>
    stages.get(focused.value) ?? stages.get(panes.value[0]?.session ?? null)
  const focus_pane = session => {
    stages.get(session)?.querySelector('canvas')?.focus()
  }
  const mounted = ref(false)
  const mount_problem = ref('')
  const connection = ref(TERMINAL.states.idle)
  const loading = computed(() =>
    ['mounting', 'connecting'].includes(connection.value)
  )
  const stage_lines = ref([])
  const record_stage = event => {
    if (event?.state !== 'complete' || !Number.isFinite(event.ms)) return
    if (
      typeof event.stage !== 'string' ||
      !Object.hasOwn(startup_stages, event.stage)
    )
      return
    stage_lines.value = [
      ...stage_lines.value,
      { stage: event.stage, ms: event.ms }
    ]
  }
  const startup = use_actor_startup(current_user, {
    on_event: event => {
      page_start.stage(event)
      record_stage(event)
    }
  })
  const connection_progress = ref(
    /** @type {import('#root/src/harness/startup.js').StartupEvent | null} */ (
      null
    )
  )
  const feedback_progress = computed(() => {
    if (props.finding || props.problem) return props.progress
    if (startup.finding.value) return startup.progress.value
    return connection_progress.value
  })
  let left = false
  let attempt_id = 0
  /** The newest connect attempt per pane; clearing it cancels them all. */
  const latest = new Map()

  const to = next => {
    const was = loading.value
    connection.value = TERMINAL.move(connection.value, next)
    if (loading.value !== was) set_working(loading.value)
  }

  const connect_terminal = async (user, actor, size, session = null) => {
    if (left) throw new DOMException('Terminal cancelled', 'AbortError')
    const attempt = ++attempt_id
    latest.set(session, attempt)
    stage_lines.value = []
    connection_progress.value = null
    mount_problem.value = ''
    to('connecting')
    /** @type {((state?: import('#root/src/harness/startup.js').StartupResult) => void) | null} */
    let finish = null
    try {
      const ready = await startup.prepare(actor)
      if (left || attempt !== latest.get(session))
        throw new DOMException('Terminal cancelled', 'AbortError')
      const trace = create_startup_trace({
        id: ready.startup_id,
        report: event => {
          page_start.stage({ ...event, source: 'terminal' })
          record_stage(event)
          if (!left && attempt === latest.get(session))
            connection_progress.value = { ...event, source: 'terminal' }
        }
      })
      finish = trace.begin('connecting_terminal')
      const socket = await open_terminal(user, ready.id, { ...size, session })
      if (left || attempt !== latest.get(session)) {
        socket.close()
        throw new DOMException('Terminal cancelled', 'AbortError')
      }
      let opened = false
      const first_output = event => {
        if (JSON.parse(event.data).op !== 'data') return
        socket.removeEventListener('message', first_output)
        page_start.output()
        const row = page_start.take()
        if (row)
          save_start(row, {
            owner: user?.phoneNumber,
            store: synced
          }).catch(error => console.warn('terminal start not saved', error))
      }
      socket.addEventListener('message', first_output)
      socket.addEventListener('open', () => {
        if (left || attempt !== latest.get(session)) return
        opened = true
        finish?.()
        to('open')
      })
      socket.addEventListener('close', () => {
        if (left || attempt !== latest.get(session)) return
        finish?.('failed')
        if (!opened) mount_problem.value = 'Terminal connection closed'
        to(opened ? 'idle' : 'failed')
      })
      socket.addEventListener('error', () => {
        if (left || attempt !== latest.get(session)) return
        finish?.('failed')
        mount_problem.value = 'Terminal connection failed'
        to('failed')
      })
      return socket
    } catch (error) {
      finish?.('failed')
      if (!left && attempt === latest.get(session)) {
        connection_progress.value ??= startup.progress.value
        mount_problem.value = error.message
        to('failed')
      }
      throw error
    }
  }

  const wake_terminal = () => emit('wake')

  const mount_pane = async (mount, user, actor, { session }) => {
    if (terminals.has(session)) return
    const stage = stages.get(session)
    if (!stage) return
    terminals.set(session, null)
    const parked = props.sleeping
    const terminal = await mount(stage, {
      actor,
      wasm_url: new URL(wasm_url, location.href),
      focus: view.value === 'tui' && session === panes.value.at(-1)?.session,
      open: size => connect_terminal(user, actor, size, session),
      on_exit: () => close_pane(session),
      sleeping: parked,
      on_wake: wake_terminal
    })
    if (left || !panes.value.some(pane => pane.session === session))
      return terminal.close()
    terminals.set(session, terminal)
  }

  const close_terminals = () => {
    for (const terminal of terminals.values()) terminal?.close()
    terminals.clear()
  }

  const cancel = () => {
    latest.clear()
    close_terminals()
    to('idle')
  }

  /**
   * The panes the person left open on this actor. No saved layout yet, or an
   * older halo, keeps what is shown: one pane on first open.
   */
  const restore_layout = async (user, actor) => {
    try {
      tree.value = from_saved(await load_layout(user, actor))
    } catch {}
  }

  const keep_layout = () => {
    const user = current_user.value
    if (!user || !props.actor) return
    save_layout(user, props.actor, { tree: tree.value }).catch(() => {})
  }

  const mount_terminal = async () => {
    if (mounted.value || (!props.actor && !props.sleeping) || !wide.value)
      return
    mounted.value = true
    mount_problem.value = ''
    to('mounting')
    try {
      const user = current_user.value
      const { actor } = props
      if (actor) await restore_layout(user, actor)
      await next_tick()
      const { mount } = await import('@/terminal/terminal.js')
      if (left) return
      // eslint-disable-next-line no-await-in-loop -- panes mount in layout order, one terminal socket at a time
      for (const pane of panes.value) await mount_pane(mount, user, actor, pane)
    } catch (thrown) {
      mount_problem.value = `TUI: ${thrown.message}`
      to('failed')
    } finally {
      if (connection.value === 'mounting') to('idle')
    }
  }

  /** Split the focused pane: `row` puts the new one right, `column` below. */
  const split = async direction => {
    if (panes.value.length >= MAX_PANES) return
    const used = new Set(panes.value.map(pane => pane.session))
    let n = 1
    while (used.has(`p${n}`)) n++
    const pane = { session: `p${n}` }
    const at = used.has(focused.value)
      ? focused.value
      : panes.value.at(-1).session
    tree.value = split_at(tree.value, at, direction, pane.session)
    keep_layout()
    await next_tick()
    const { mount } = await import('@/terminal/terminal.js')
    await mount_pane(mount, current_user.value, props.actor, pane)
    focus_pane(pane.session)
  }

  /** Closing a pane detaches it; its shell keeps running on the actor. */
  const close_pane = session => {
    if (session === null) return
    terminals.get(session)?.close()
    terminals.delete(session)
    tree.value = remove_pane(tree.value, session)
    keep_layout()
    if (focused.value === session) {
      focused.value = null
      next_tick(() => focus_pane(panes.value.at(-1)?.session ?? null))
    }
  }

  const step_pane = step => {
    const at = panes.value.findIndex(pane => pane.session === focused.value)
    const next = panes.value.at((Math.max(at, 0) + step) % panes.value.length)
    focus_pane(next.session)
  }

  /** Focus the pane on that side of the focused one; nothing at an edge. */
  const move_toward = side => {
    const next = toward(tree.value, focused.value, side)
    if (next !== undefined) focus_pane(next)
  }

  const retry = () => {
    if (props.problem) return emit('retry')
    cancel()
    mounted.value = false
    return mount_terminal()
  }

  /** Each pane watches its own size; a window event covers older browsers. */
  const settle = () => window.dispatchEvent(new Event('resize'))

  watch(
    () => [shows.value.tui, props.actor, props.sleeping],
    async ([open], before) => {
      if (before && before[2] && !props.sleeping)
        for (const terminal of terminals.values()) terminal?.resume()
      else if (
        before &&
        (before[1] !== props.actor || before[2] !== props.sleeping)
      ) {
        cancel()
        tree.value = { session: null }
        focused.value = null
        mounted.value = false
      }
      if (!open) return
      await mount_terminal()
      await next_tick()
      settle()
      if (view.value === 'tui') first_stage()?.querySelector('canvas')?.focus()
    },
    { immediate: true }
  )

  const key_commands = inject('key-commands', null)
  /** Option+Space panel keys; they act only while the terminal shows. */
  const PANE_COMMANDS = {
    'view::Split_Right': () => split('row'),
    'view::Split_Down': () => split('column'),
    'view::Pane_Previous': () => panes.value.length > 1 && step_pane(-1),
    'view::Pane_Next': () => panes.value.length > 1 && step_pane(1),
    'view::Pane_Left': () => move_toward('left'),
    'view::Pane_Right': () => move_toward('right'),
    'view::Pane_Up': () => move_toward('up'),
    'view::Pane_Down': () => move_toward('down')
  }
  for (const [command, run] of Object.entries(PANE_COMMANDS))
    key_commands?.register_handler(command, {
      handler: () => shows.value.tui && run(),
      context: 'global'
    })
  on_before_unmount(() => {
    for (const command of Object.keys(PANE_COMMANDS))
      key_commands?.unregister_handler(command)
    left = true
    startup.stop()
    cancel()
  })
</script>

<template>
  <section
    id="tui-pane"
    aria-label="TUI"
    :data-open="shows.tui || undefined"
    :data-alone="view === 'tui' || undefined"
    :inert="!shows.tui || undefined"
    :aria-busy="finding || loading || undefined"
    @transitionend.self="settle">
    <header>
      <slot />
    </header>
    <as-connection-feedback
      v-if="problem || mount_problem || finding || loading"
      :problem="problem || mount_problem"
      :progress="feedback_progress"
      :stages="stage_lines"
      @retry="retry" />
    <section v-if="mounted" data-panes>
      <section
        v-for="item in panes"
        :key="item.session ?? 'main'"
        :ref="stage_ref(item.session)"
        data-terminal
        :style="place_style(item.session)"
        :data-focused="focused === item.session || undefined"
        @focusin="focused = item.session"
        :aria-label="item.session ? `Terminal ${item.session}` : 'Terminal'">
        <canvas tabindex="0" />
        <output />
      </section>
    </section>
  </section>
</template>

<style lang="stylus">
  section#tui-pane {
    chat-width = page-width
    position: fixed;
    inset-block: 0;
    inset-inline-start: chat-width;
    inset-inline-end: 0;
    z-index: 11;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    padding-top: env(safe-area-inset-top, 0px);
    background: var(--surface);
    translate: 100% 0;
    visibility: hidden;
    transition-property: translate, visibility, inset-inline-start;
    transition-duration: var(--duration-subject, 0.3s);
    transition-timing-function: var(--ease-reveal, ease-out);
    &[data-open] {
      translate: 0 0;
      visibility: visible;
    }
    &[data-alone] {
      inset-inline-start: 0;
    }
    @media (prefers-reduced-motion: reduce) {
      transition-duration: 0.01ms;
    }
    & > header {
      padding: base-line;
      &:has(> nav[itemtype$='/SiteNavigationElement']) {
        padding: 0;
      }
    }
    & > section[aria-label='Connection status'] {
      grid-area: 2 / 1;
      z-index: 1;
      &:not([aria-busy]) {
        align-items: center;
        justify-content: center;
        text-align: center;
      }
    }
    & > section[data-panes] {
      grid-area: 2 / 1;
      position: relative;
      min-block-size: 0;
      background: var(--muted-text);
    }
    & > section[data-panes]:has(> section[data-terminal] + section[data-terminal]) > section[data-focused] {
      box-shadow: inset 0 2px 0 var(--accent, currentColor);
    }
    & section[data-terminal] {
      position: absolute;
      box-sizing: border-box;
      background: var(--surface);
      overflow: hidden;
      padding: (base-line / 2);
      user-select: none;
      & > canvas {
        display: block;
        outline: none;
        cursor: text;
      }
      & > output {
        position: absolute;
        inset-block-end: 0;
        inset-inline-end: (base-line / 2);
        color: var(--muted-text);
        font-family: ui-monospace, Menlo, monospace;
        pointer-events: none;
      }
    }
  }
</style>
