import { current_user } from '@/utils/serverless'
import {
  ask,
  fresh,
  history as explorer_history,
  stop as stop_explorer,
  command as explorer_command,
  take_back as take_back_explorer,
  take_fresh_note,
  watch_owner,
  follow
} from '@/utils/explorer'
import { create_startup_trace } from '../../harness/startup.js'
import {
  chat_warning,
  readable_error,
  run_chat_command,
  send_chat,
  watch_chat
} from '@/utils/chat'
import { chat_commands, parse_chat_command } from '@/utils/chat-commands'
import { answer_page_request } from '@/utils/chat-page'
import { commands } from '@/utils/explorer-brief'
import { computed, ref, watch as watch_ref } from 'vue'
import {
  contextual_message,
  note_load,
  read_contextual_message
} from '@/utils/chat-context'

const RECONNECT_MS = 2000
/** A stream that keeps failing backs off, so a dead tab cannot poll forever. */
const RECONNECT_MAX_MS = 60_000
const GONE = 404
/** A turn on screen: the person's message and the reply. */
const TURN = 2
const START_TIMEOUT_MS = 60_000
const STARTUP_EVENT_LIMIT = 100
const PI_NOT_READY = 'Pi is not running in the terminal'
const DAY = 10

/** What a command's reply says in the status line. */
const reply_status = reply =>
  reply?.models
    ? `${reply.text}. Available: ${reply.models.join(', ')}`
    : (reply?.text ?? '')

/**
 * Chat commands run against the actor and report through the status line.
 * Reloading the view after \`/new\` needs the messages ref, so the setter comes in.
 * @param {{ actor: import('vue').Ref<string | null>, messages: { value: Array<{ sender: string, text: string }> }, status: { value: string }, set_messages: (next: never[]) => void, in_browser: () => boolean }} options
 */
const make_command_runner = ({
  actor,
  messages,
  status,
  set_messages,
  in_browser
}) => {
  const last_reply = () =>
    messages.value.findLast(message => message.sender === 'Realness')?.text

  const passing = ref('')
  /** Run a command and report it; resolves false when it failed. */
  const run = async command => {
    status.value = ''
    try {
      if (command.name === 'copy') {
        const reply = last_reply()
        if (!reply) throw new Error('No reply to copy')
        await navigator.clipboard.writeText(reply)
        status.value = 'Copied'
        passing.value = status.value
        return true
      }
      const user = /** @type {NonNullable<typeof current_user.value>} */ (
        current_user.value
      )
      const reply = in_browser()
        ? await explorer_command({
            ...command,
            user_id: user.uid,
            token: () => user.getIdToken()
          })
        : await run_chat_command(user, actor.value, command.name, command.args)
      if (command.name === 'new') set_messages([])
      status.value = reply_status(reply)
      passing.value = status.value
    } catch (thrown) {
      status.value = readable_error(thrown.message)
      return false
    }
    return true
  }
  return Object.assign(run, { passing })
}

/**
 * A message sent before Pi answers shows in the conversation at once and goes
 * to Pi the moment history proves it is listening.
 * @param {{ actor: { value: string | null }, draft: { value: string }, status: { value: string }, messages: { value: Array<object> }, working: { value: boolean }, open_watch: () => Promise<unknown> | undefined }} options
 */
const make_waiting = ({
  actor,
  draft,
  status,
  messages,
  working,
  open_watch
}) => {
  const waiting = ref(false)
  /** @type {{ text: string, context: object | null } | null} */
  let held = null
  /** @type {{ sender: string, text: string } | null} */
  let shown = null

  const forget_shown = () => {
    if (!shown) return
    const at = messages.value.indexOf(shown)
    if (at >= 0) messages.value.splice(at, 1)
    shown = null
  }

  const deliver = async () => {
    if (!held) return
    const message = held
    held = null
    waiting.value = false
    try {
      const load = note_load(message.context)
      const text = contextual_message(message.text, message.context)
      const outcome = load
        ? await send_chat(current_user.value, actor.value, text, { load })
        : await send_chat(current_user.value, actor.value, text)
      status.value = outcome === 'queued' ? 'Queued for after this turn' : ''
    } catch (thrown) {
      forget_shown()
      working.value = false
      status.value = readable_error(thrown.message)
      if (!draft.value) draft.value = message.text
    }
  }

  return {
    waiting,
    hold(text, context) {
      held = { text, context }
      shown = { sender: 'You', text, ...(context ? { context } : {}) }
      messages.value.push(shown)
      draft.value = ''
      status.value = ''
      waiting.value = true
      working.value = true
      void open_watch()
    },
    deliver,
    /** History replaced the view; keep the message until Pi echoes it. */
    keep_shown() {
      if (shown && !messages.value.includes(shown)) messages.value.push(shown)
    },
    /** Pi echoed a message; true when it was the one already on screen. */
    echoed(text) {
      if (!shown || shown.text !== read_contextual_message(text).text)
        return false
      shown = null
      return true
    },
    /** The wake failed: take the message back to the composer. */
    give_back() {
      if (!held) return
      const { text } = held
      held = null
      waiting.value = false
      working.value = false
      forget_shown()
      if (!draft.value) draft.value = text
    },
    clear() {
      held = null
      shown = null
      waiting.value = false
    }
  }
}

/** Keep initial bridge readiness separate from failures after Pi has started. */
const create_startup_status = (status, get_startup_id) => {
  const starting = ref(false)
  const events = ref(
    /** @type {import('../../harness/startup.js').StartupEvent[]} */ ([])
  )
  const make_trace = id =>
    create_startup_trace({
      id,
      report: event => {
        if (events.value.length === STARTUP_EVENT_LIMIT) events.value.shift()
        events.value.push({ ...event, source: 'chat' })
      }
    })
  let trace = make_trace(get_startup_id() ?? crypto.randomUUID())
  /** @type {ReturnType<typeof trace.begin> | null} */
  let finish = null
  /** @type {number | null} */
  let started = null
  const ready = ref(false)
  let problem = ''
  const set_starting = active => {
    if (starting.value === active) return
    starting.value = active
  }
  return {
    starting,
    events,
    /** Whether the bridge has answered at least once. */
    ready_now: () => ready.value,
    connection_problem: computed(() =>
      !ready.value && events.value.at(-1)?.state === 'failed'
        ? status.value
        : ''
    ),
    get id() {
      return trace.id
    },
    begin() {
      const requested = get_startup_id()
      if (requested && requested !== trace.id) {
        finish?.('cancelled')
        trace = make_trace(requested)
        finish = null
      }
      if (!finish) finish = trace.begin('connecting_chat')
      if (started !== null) return
      started = Date.now()
      status.value = 'Starting...'
      set_starting(true)
    },
    ready() {
      finish?.()
      finish = null
      ready.value = true
      if (status.value === 'Starting...' || status.value === problem)
        status.value = ''
      problem = ''
      set_starting(false)
    },
    failed(message) {
      problem = readable_error(message)
      const awaiting_pi =
        !ready.value &&
        problem === PI_NOT_READY &&
        started !== null &&
        Date.now() - started < START_TIMEOUT_MS
      status.value = awaiting_pi ? 'Starting...' : problem
      if (!awaiting_pi) {
        finish?.('failed')
        finish = null
      }
      set_starting(awaiting_pi)
    },
    retry() {
      finish?.('cancelled')
      finish = null
      started = null
      problem = ''
      set_starting(false)
    },
    /** The halo closed the stream on purpose; wait for the next message. */
    sleep() {
      finish?.('cancelled')
      finish = null
      started = null
      if (status.value === 'Starting...') status.value = ''
      set_starting(false)
    },
    stop() {
      finish?.('cancelled')
      finish = null
      set_starting(false)
    }
  }
}

/** How a handoff note opens; chats from before 3.0.9 still hold them. */
const HANDOFF_MARK = 'Earlier in this chat.'

/**
 * Durable's transcript as chat messages. A handoff note is chat's own words
 * to itself, so it never shows as the person's.
 * @param {Array<{ role: string, text: string, thinking?: string, at?: number }>} history
 */
const to_view = history =>
  history
    .filter(message => !message.text?.startsWith(HANDOFF_MARK))
    .map(message => ({
      sender: message.role === 'user' ? 'You' : 'Realness',
      ...(message.role === 'user'
        ? read_contextual_message(message.text)
        : {
            text: message.text,
            ...(message.thinking ? { thinking: message.thinking } : {}),
            ...(message.at ? { at: message.at } : {})
          })
    }))

const STRAY_KEYS = /^[`~\s]*$/

/**
 * Clear a draft of only tildes and backticks: keys meant to open chat.
 * @param {import('vue').Ref<string>} draft
 */
const drop_stray = draft => {
  if (!STRAY_KEYS.test(draft.value.trim())) return false
  draft.value = ''
  return true
}

/**
 * A draft sent while the last one is still on its way waits its turn; none is
 * dropped. The person's newer typing stays in the box while each one goes.
 * @param {{ draft: { value: string }, status: { value: string }, send_now: () => Promise<void> }} options
 */
const queue_sends = ({ draft, status, send_now }) => {
  /** @type {string[]} */
  const queued = []
  let busy = false
  const once = async () => {
    busy = true
    await send_now().finally(() => {
      busy = false
    })
  }
  const send = async () => {
    if (busy) {
      const message = draft.value.trim()
      if (!message) return
      queued.push(message)
      draft.value = ''
      status.value = 'Queued for after this turn'
      return
    }
    await once()
    return drain()
  }
  const drain = async () => {
    if (!queued.length || busy) return
    const typing = draft.value
    draft.value = /** @type {string} */ (queued.shift())
    await once()
    if (!draft.value) draft.value = typing
    return drain()
  }
  return send
}

const explorer_turn = async ({
  message,
  messages,
  draft,
  status,
  working,
  on_change,
  context = /** @type {Record<string, unknown> | null} */ (null),
  load = /** @type {string | null} */ (null),
  shown = false
}) => {
  const user = current_user.value
  if (!user) return null
  if (!shown) {
    working.value = true
    status.value = ''
    messages.value.push({
      sender: 'You',
      text: message,
      ...(context ? { context } : {})
    })
    draft.value = ''
    messages.value.push({ sender: 'Realness', text: '', thinking: '' })
  }
  const reply = messages.value.at(-1)
  const person = { user_id: user.uid, token: () => user.getIdToken() }
  try {
    if (await fresh(person)) messages.value = messages.value.slice(-TURN)
    const note = take_fresh_note()
    const asked = note ? { ...context, gap: note } : context
    const outcome = await ask({
      text: contextual_message(message, asked),
      load,
      user_id: user.uid,
      token: () => user.getIdToken(),
      on_delta: text => {
        reply.text += text
        on_change()
      },
      on_thinking: text => {
        reply.thinking = (reply.thinking ?? '') + text
        on_change()
      }
    })
    if (outcome.text) reply.text = outcome.text
    if (outcome.thinking) reply.thinking = outcome.thinking
    reply.at = Date.now()
    return null
  } catch (thrown) {
    if (thrown.name !== 'TakenError')
      status.value = readable_error(thrown.message)
    if (!draft.value) draft.value = message
    return null
  } finally {
    if (!reply.thinking?.trim()) delete reply.thinking
    working.value = false
    on_change()
  }
}

/**
 * Near a model-use limit, say so once per step per day.
 * @param {import('vue').Ref<string | null>} actor
 * @param {import('vue').Ref<string>} status
 */
const check_limit = async (actor, status) => {
  const warn = await chat_warning(current_user.value, actor.value)
  if (!warn) return
  const day = new Date().toISOString().slice(0, DAY)
  const key = `realness-warned ${day} ${warn.limit} ${warn.at ?? ''}`
  if (localStorage.getItem(key)) return
  localStorage.setItem(key, '1')
  status.value = warn.message
}

/**
 * The actor's one Pi session as a conversation: the watch draws both sides
 * of every turn, and sending hands Pi the message with its page snapshot.
 * @param {import('vue').Ref<string | null>} actor
 * @param {{ on_change?: () => void, get_context?: () => {path: string, title: string, text: string} | null, set_working?: (active: boolean) => void, get_startup_id?: () => string | null, follows_actor?: () => boolean }} [options]
 */
/** Apply streamed actor records to the current chat view. */
const make_record_handler =
  ({ actor, messages, working, status, footer, startup, waiting_state }) =>
  (record, streaming) => {
    let reply = streaming
    if (record.type === 'footer') {
      footer.value = {
        plan: record.plan,
        branch: record.branch,
        branch_level: record.branch_level,
        parts: record.parts
      }
      return reply
    }
    if (record.type === 'history') {
      startup.ready()
      void waiting_state.deliver()
      messages.value = to_view(record.messages)
      waiting_state.keep_shown()
    }
    if (record.type === 'working') working.value = record.on
    if (record.type === 'user' && !waiting_state.echoed(record.text))
      messages.value.push({
        sender: 'You',
        ...read_contextual_message(record.text)
      })
    if (record.type === 'thinking') {
      if (!reply) {
        messages.value.push({ sender: 'Realness', text: '' })
        reply = messages.value.at(-1)
      }
      reply.thinking = (reply.thinking ?? '') + record.text
    }
    if (record.type === 'delta') {
      if (!reply) {
        messages.value.push({ sender: 'Realness', text: '' })
        reply = messages.value.at(-1)
      }
      reply.text += record.text
    }
    if (record.type === 'assistant_end') {
      if (!record.text.trim()) {
        if (reply && !reply.thinking?.trim())
          messages.value.splice(messages.value.indexOf(reply), 1)
      } else if (reply) {
        reply.text = record.text
        if (record.thinking) reply.thinking = record.thinking
      } else
        messages.value.push({
          sender: 'Realness',
          text: record.text,
          ...(record.thinking ? { thinking: record.thinking } : {})
        })

      if (record.error) status.value = readable_error(record.error)
      else check_limit(actor, status)
      return null
    }
    if (record.type === 'page_request') {
      const send = answer =>
        run_chat_command(current_user.value, actor.value, 'page', answer)
      void answer_page_request(record, localStorage.me, send).then(send)
      return reply
    }
    if (record.type === 'assistant') return null
    if (record.type === 'error') throw new Error(record.text)
    return reply
  }

const create_message_preparer =
  ({
    actor,
    startup,
    run,
    get_context,
    on_change,
    messages,
    draft,
    status,
    working,
    waiting_state,
    pi_commands,
    in_browser
  }) =>
  async message => {
    const command = parse_chat_command(message, pi_commands.value)
    if (command?.unknown) {
      status.value = `Unknown command /${command.name}. Try ${chat_commands.map(known => `/${known.name}`).join(', ')}`
      return null
    }
    if (command) {
      draft.value = ''
      if (!(await run(command)) && !draft.value) draft.value = message
      return null
    }
    const page = get_context()
    const browser = in_browser()
    const load = note_load(page)
    if (browser) {
      working.value = true
      status.value = ''
      draft.value = ''
      messages.value.push({
        sender: 'You',
        text: message,
        ...(page ? { context: page } : {})
      })
      messages.value.push({ sender: 'Realness', text: '', thinking: '' })
    }
    const context = page
    const sent_message = contextual_message(message, context)
    console.info('chat page context', context, sent_message)
    if (browser)
      return explorer_turn({
        message,
        context,
        load,
        messages,
        draft,
        status,
        working,
        on_change,
        shown: true
      })
    if (actor.value && startup.ready_now()) return { text: sent_message, load }
    waiting_state.hold(message, context)
    return null
  }

/**
 * The chat watch: history, then one live stream per actor. A stream the halo
 * closes on purpose waits for the user; only a failure reconnects, with backoff.
 * @param {{ actor: import('vue').Ref<string | null>, messages: import('vue').Ref<Array<object>>, working: import('vue').Ref<boolean>, status: import('vue').Ref<string>, on_change: () => void, startup: ReturnType<typeof create_startup_status>, waiting_state: ReturnType<typeof make_waiting>, apply: (record: any, streaming: any) => any, in_browser: () => boolean }} options
 */
const make_watch = ({
  actor,
  messages,
  working,
  status,
  on_change,
  startup,
  waiting_state,
  apply,
  in_browser
}) => {
  let in_flight = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let watch_timer = undefined
  let watch_generation = 0
  /** @type {AbortController | null} */
  let watching = null
  let stopped = false
  let reconnects = 0

  const watch = async (target = null) => {
    if (stopped) return
    const user = current_user.value
    if (user && in_browser()) {
      try {
        const history = await explorer_history({
          user_id: user.uid,
          token: () => user.getIdToken()
        })
        if (!stopped && !working.value) messages.value = to_view(history)
      } catch (error) {
        if (error.name !== 'TakenError')
          status.value = readable_error(error.message)
      }
      return
    }
    const actor_id = target ?? actor.value
    if (!actor_id) return
    const generation = ++watch_generation
    clearTimeout(watch_timer)
    watching?.abort()
    startup.begin()
    watching = new AbortController()
    let reply = null
    let failed = false
    in_flight = true
    working.value = waiting_state.waiting.value
    try {
      const records = await watch_chat(current_user.value, actor_id, {
        signal: watching.signal
      })
      reconnects = 0
      for await (const record of records) {
        if (stopped || generation !== watch_generation) return
        reply = apply(record, reply)
        on_change()
      }
    } catch (thrown) {
      if (stopped || generation !== watch_generation) return
      startup.failed(thrown.message)
      if (!startup.starting.value) waiting_state.give_back()
      if (thrown.status === GONE) {
        status.value = 'This chat no longer exists.'
        return
      }
      failed = true
      reconnects += 1
    } finally {
      if (generation === watch_generation) in_flight = false
    }
    if (stopped || generation !== watch_generation) return
    working.value = waiting_state.waiting.value
    if (!failed) {
      startup.sleep()
      return
    }
    watch_timer = setTimeout(
      watch,
      Math.min(
        RECONNECT_MS * 2 ** Math.max(0, reconnects - 1),
        RECONNECT_MAX_MS
      )
    )
  }

  return {
    watch,
    /** Whether a stream is open; a queued message opens one only when idle. */
    busy: () => in_flight,
    stop() {
      stopped = true
      clearTimeout(watch_timer)
      watching?.abort()
    }
  }
}

/** The app's busy count covers every chat turn, so an update waits for it. */
const hold_working = (working, startup, set_working) =>
  watch_ref(
    () => working.value || startup.starting.value,
    active => set_working(active),
    { flush: 'sync' }
  )

export const use_chat = (
  actor,
  {
    on_change = () => {},
    get_context = () => null,
    set_working = () => {},
    get_startup_id = () => null,
    follows_actor = () => false
  } = {}
) => {
  /** Signed in, chat answers in the browser unless it follows a plan's actor. */
  const in_browser = () => Boolean(current_user.value) && !follows_actor()
  const messages = ref(
    /** @type {Array<{sender: string, text: string, context?: {path: string, title: string, text?: string}}>} */ ([])
  )
  const draft = ref('')
  const status = ref('')
  /** The footer's values as Pi last drew them; empty until the bridge sends them. */
  const footer = ref(
    /** @type {{ plan: string, branch: string | null, branch_level: string, parts: Array<{ text: string, level: string }> } | null} */ (
      null
    )
  )
  const working = ref(false)
  const taken = ref(false)
  const stop_owner = watch_owner(value => {
    taken.value = value
  })
  const stop_following = follow(history => {
    messages.value = to_view(history)
    on_change()
  })
  const startup = create_startup_status(status, get_startup_id)
  hold_working(working, startup, set_working)
  /** @type {ReturnType<typeof make_watch> | null} */ let watcher = null
  const waiting_state = make_waiting({
    actor,
    draft,
    status,
    messages,
    working,
    open_watch: () => (watcher?.busy() ? undefined : watcher?.watch())
  })
  const apply = make_record_handler({
    actor,
    messages,
    working,
    status,
    footer,
    startup,
    waiting_state
  })
  watcher = make_watch({
    actor,
    messages,
    working,
    status,
    on_change,
    startup,
    waiting_state,
    apply,
    in_browser
  })
  const { watch } = watcher
  /** @type {import('vue').Ref<Array<{ name: string, description: string }>>} */
  const pi_commands = ref([])
  /** @type {string | null} */
  let pi_commands_actor = null
  const run = make_command_runner({
    actor,
    messages,
    status,
    set_messages: next => (messages.value = next),
    in_browser
  })

  const prepare = create_message_preparer({
    actor,
    startup,
    run,
    get_context,
    on_change,
    messages,
    draft,
    status,
    working,
    waiting_state,
    pi_commands,
    in_browser
  })

  /** Pi's own commands, asked for once per actor; signed-in chat offers the harness skills. */
  const load_pi_commands = async () => {
    if (in_browser()) {
      pi_commands.value = commands
      return
    }
    if (pi_commands_actor === actor.value || !actor.value) return
    pi_commands_actor = actor.value
    try {
      const reply = await run_chat_command(
        current_user.value,
        actor.value,
        'commands'
      )
      pi_commands.value = reply?.commands ?? []
    } catch {
      pi_commands_actor = null
    }
  }

  const send_now = async () => {
    const message = draft.value.trim()
    if (drop_stray(draft)) return
    if (taken.value) take_back_explorer()
    const previous_messages = new Set(messages.value)
    const prepared = await prepare(message)
    if (!prepared) return
    const { text: sent_message, load } = prepared
    draft.value = ''
    status.value = ''
    try {
      const outcome = load
        ? await send_chat(current_user.value, actor.value, sent_message, {
            load
          })
        : await send_chat(current_user.value, actor.value, sent_message)
      if (outcome === 'queued') status.value = 'Queued for after this turn'
    } catch (thrown) {
      status.value = readable_error(thrown.message)
      const accepted = messages.value.some(
        entry =>
          !previous_messages.has(entry) &&
          entry.sender === 'You' &&
          entry.text === message
      )
      if (!accepted && !draft.value) draft.value = message
    }
  }

  const send = queue_sends({ draft, status, send_now })

  const retry = () => {
    startup.retry()
    return watch()
  }

  /** This tab takes the log back from whichever tab has it. */
  const take_back = () => {
    take_back_explorer()
    return watch()
  }

  const stop_browser = () =>
    stop_explorer().catch(error => {
      status.value = readable_error(error.message)
    })

  const stop = () => {
    stop_owner()
    stop_following()
    watcher?.stop()
    waiting_state.clear()
    startup.stop()
    return stop_browser()
  }

  return {
    passing: run.passing,
    messages,
    draft,
    status,
    footer,
    working,
    taken,
    take_back,
    starting: startup.starting,
    waiting: waiting_state.waiting,
    get startup_id() {
      return startup.id
    },
    startup_events: startup.events,
    connection_problem: startup.connection_problem,
    watch,
    retry,
    send,
    pi_commands,
    load_pi_commands,
    /** Clear the view; Pi's history remains. */
    clear() {
      messages.value = []
    },
    stop,
    stop_browser
  }
}
