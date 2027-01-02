import { browser_settings } from '../../settings/environments.js'
import { create_vm_env } from './vm-env.js'
import { current_user } from './serverless.js'
import { synced } from './storage-mode.js'
import { create_vm_files } from './vm-files.js'
import { with_vault } from './vault-files.js'
import { read_history as read_log } from './durable-read.js'
import { EXPLORER_CHAT, explorer_sections } from './explorer-brief.js'
import { voiced } from './chat-voice.js'
import { page_tool } from './chat-page.js'
import { actor_tool } from './chat-actor.js'
import { pi_tools } from './chat-pi-tools.js'
import { shared_tool } from './chat-shared.js'
import { vault_tool } from './chat-vault.js'
import { page_once } from './chat-context.js'
import { new_chat_session, save_chat_session } from './chat-session.js'
import {
  on_plan_written,
  on_vault_write,
  plan_writes,
  vault_writes
} from './chat-plan.js'
import {
  claim_view,
  compare_tails,
  publish_view,
  upstream_note,
  watch_view
} from './explorer-view.js'
import {
  explorer_provider,
  assistant_text,
  assistant_failure
} from './explorer-provider.js'

const DB_NAME = 'realness-explorer'
/** Quiet time that starts a new session, as in the terminal. */
const GAP_MS = 3_600_000
const BRANCH = 'realness.branch'
const UPSTREAM = 'realness.upstream'
/** This tab's name as a writer on every device. */
const WRITER =
  globalThis.crypto?.randomUUID?.() ?? `tab-${Date.now()}-${Math.random()}`

const EXPLORER_MODEL = {
  provider: 'realness-proxy',
  modelId: 'house'
}

/** @typedef {{ pi: any, storage: any, harness: any, root: any, database: string, remote: ReturnType<typeof create_vm_env> }} Explorer */
/** @type {Promise<any> | null} */
let bundle = null
/** @type {Explorer | null} */
let open_now = null
/** @type {{ database: string, promise: Promise<Explorer> } | null} */
let opening = null
/** Set when another tab took this person's log; nothing reopens it until take_back. */
let taken = false
/** @type {Set<(taken: boolean) => void>} */
const watchers = new Set()
/** @type {Set<(messages: Array<{ role: string, text: string }>) => void>} */
const followers = new Set()
/** @type {BroadcastChannel | null} */
let channel = null
/** The gate view this tab last saw: who wrote, at what tail. */
/** @type {{ writer: string | null, tail: number }} */
let seen = { writer: null, tail: 0 }
/** Lines the gate held when this tab last published: the branch anchor. */
let published = 0
/** This tab committed since its last publish reached the gate. */
let local_moved = false
/** @type {AbortController | null} */
let viewing = null
/** @type {(() => Promise<string>) | null} */
let view_token = null

class TakenError extends Error {
  name = 'TakenError'
  constructor() {
    super('Another tab is using this chat')
  }
}

const announce = value => {
  taken = value
  for (const watcher of watchers) watcher(value)
}

/** Close what this tab holds without writing; the other tab owns the log now. */
const give_up = async () => {
  if (taken) return
  announce(true)
  const session = open_now ?? (await opening?.promise.catch(() => null))
  open_now = null
  if (!session) return
  const context = session.pi.BACKGROUND_CONTEXT
  await session.harness.close(context).catch(() => {})
  await session.remote.cleanup().catch(() => {})
  await session.storage.close(context).catch(() => {})
}

const listen = database => {
  if (channel || typeof BroadcastChannel === 'undefined') return
  channel = new BroadcastChannel(DB_NAME)
  channel.onmessage = ({ data }) => {
    if (data?.claimed === database) void give_up()
    if (data?.committed === database && taken) void reread(database)
  }
}

const claim = database => {
  listen(database)
  channel?.postMessage({ claimed: database })
}

/**
 * Hear when another tab takes or this tab takes back the log.
 * @param {(taken: boolean) => void} watcher
 */
export const watch_owner = watcher => {
  watchers.add(watcher)
  watcher(taken)
  return () => watchers.delete(watcher)
}

/** Let this tab open the log again; the next call claims it. */
export const take_back = () => announce(false)

const tell = lines => {
  for (const follower of followers) follower(lines)
}

/** Publish this writer's transcript to every device; offline leaves it local. */
const publish = async () => {
  const session = open_now
  if (!session || taken || !view_token) return
  const context = session.pi.BACKGROUND_CONTEXT
  let tail
  let lines
  try {
    tail = await session.pi.readTail(session.storage, context)
    lines = to_lines(await session.pi.readTranscript(session.storage, context))
  } catch {
    return
  }
  try {
    if (session !== open_now) return
    const reply = await publish_view(view_token, {
      writer: WRITER,
      tail,
      lines
    })
    if (reply.ok) {
      seen = { writer: WRITER, tail }
      published = lines.length
      local_moved = false
    } else await arrive(reply.current)
  } catch {
    local_moved = true
  }
}

/** Keep the gate's view of another device, in case this log branches later. */
let upstream_lines = []
/** The last conversation another device published, for /upstream. */
let other = { writer: null, lines: [] }

const note_other = view => {
  if (view.writer && view.writer !== WRITER)
    other = { writer: view.writer, lines: view.lines ?? [] }
}

/** A returning or refused writer compares tails and continues, yields, or branches. */
const arrive = async found => {
  upstream_lines = found.lines ?? []
  note_other(found)
  if (taken) {
    if (found.writer && found.writer !== WRITER) tell(upstream_lines)
    return
  }
  const decision = compare_tails({ writer: WRITER, seen, local_moved }, found)
  if (decision === 'yield') {
    seen = { writer: found.writer, tail: found.tail }
    await give_up()
    tell(upstream_lines)
    return
  }
  if (decision === 'branch') await record_branch(found)
  if (view_token) await claim_view(view_token, WRITER).catch(() => {})
  await publish()
}

/** Mark this log a branch of the device that wrote while it was away. */
const record_branch = async found => {
  const session = open_now
  if (!session) return
  const context = session.pi.BACKGROUND_CONTEXT
  const submission = await session.root.submit(
    {
      type: 'write',
      entry: {
        kind: BRANCH,
        data: {
          parent: found.writer,
          parent_tail: found.tail,
          anchor: published,
          upstream: (found.lines ?? []).slice(published),
          lines: found.lines ?? []
        }
      }
    },
    context
  )
  await submission.wait(context)
}

const hear = record => {
  if (record.type === 'claimed') {
    if (record.writer === WRITER) return
    seen = { ...seen, writer: record.writer }
    void give_up()
    return
  }
  seen = { writer: record.writer, tail: record.tail }
  upstream_lines = record.lines ?? []
  note_other(record)
  if (record.writer !== WRITER && taken) tell(upstream_lines)
}

/** Follow the person's view on every device, and hold the pen there. */
const join_view = token => {
  view_token = token
  if (viewing) {
    void claim_view(token, WRITER)
      .then(() => publish())
      .catch(() => {})
    return
  }
  viewing = new AbortController()
  void watch_view(token, {
    on_open: arrive,
    on_record: hear,
    signal: viewing.signal
  })
}

const lost = async error => {
  if (error?.name !== 'OwnershipLostError') return error
  await give_up()
  return new TakenError()
}

/** @returns {Promise<any>} */
const durable = () =>
  (bundle ??= import(/* @vite-ignore */ '/pi-durable.browser.js'))

const STARTING_TEXT = 'Starting an actor for you…'

/** Tells the turn in progress that its first command is starting an actor. */
let starting = () => {}

const open_explorer = async (token, database, owner) => {
  const pi = await durable()
  const storage = await pi.BrowserHtmlStorage.open(database, database, owner)
  const remote = lazy_load(
    create_vm_env({ getIdToken: token }, { on_starting: () => starting() })
  )
  let harness
  try {
    const models = pi.createModels()
    models.setProvider(
      explorer_provider(
        pi,
        new URL(
          browser_settings(import.meta.env.MODE).proxy_url,
          globalThis.location?.href
        ).href,
        token
      )
    )
    const registry = pi.createRegistry()
    registry.install(
      pi.defineExtension({
        name: 'vm-tools',
        tools: [
          pi.createBashTool(),
          pi.createReadTool(),
          plan_writes(pi.createWriteTool(), on_plan_written),
          pi.createEditTool(),
          page_tool(() => localStorage.me),
          actor_tool({ getIdToken: token }, remote),
          shared_tool(token),
          vault_tool(token),
          ...pi_tools(remote, undefined, token)
        ]
      })
    )
    registry.install(pi.createToolSearchExtension())
    registry.install(
      pi.createCodemodeExtension({
        sandbox: new pi.InlineCodemodeSandbox({
          wasm: WebAssembly.compileStreaming(fetch('/quickjs.wasm'))
        }),
        models: false,
        inlineBudget: 1
      })
    )
    registry.install(
      pi.defineExtension({
        name: 'page-once',
        hooks: [
          pi.hook(pi.GenerationTask, {
            beforeRequest: request => ({
              messages: page_once([...request.messages])
            })
          })
        ]
      })
    )
    const sections = explorer_sections()
    const voice = voiced(EXPLORER_CHAT, {
      owner: () => current_user.value?.phoneNumber ?? undefined,
      store: synced
    })
    await voice.ready
    registry.install(
      pi.defineExtension({
        name: 'explorer-self',
        sections: sections.map(({ key, text }) =>
          pi.section(key, key === 'chat' ? voice.text : () => text)
        )
      })
    )
    let files
    harness = await pi.Harness.open(
      storage,
      {
        models,
        registry,
        env: ({ cwd }) => {
          const shell = { ...remote, cwd: cwd ?? '/realness' }
          files = with_vault(
            vault_writes(create_vm_files(pi, shell), params =>
              on_vault_write(params, {
                owner: current_user.value?.phoneNumber ?? undefined,
                store: synced
              })
            ),
            pi,
            current_user.value?.phoneNumber
          )
          return { ...files, ...shell }
        }
      },
      pi.BACKGROUND_CONTEXT
    )
    const root = await harness.root(pi.BACKGROUND_CONTEXT, {
      agent: { model: EXPLORER_MODEL, cwd: '/realness' }
    })
    await root.configure({ model: EXPLORER_MODEL }, pi.BACKGROUND_CONTEXT)
    return { pi, storage, harness, root, database, remote, files: () => files }
  } catch (error) {
    if (harness) await harness.close(pi.BACKGROUND_CONTEXT)
    await remote.cleanup()
    await storage.close(pi.BACKGROUND_CONTEXT)
    throw error
  }
}

/**
 * @param {() => Promise<string>} token
 * @param {string} user_id
 * @returns {Promise<Explorer>}
 */
export const explorer = async (token, user_id) => {
  if (!user_id) throw new Error('Explorer needs a signed-in user')
  const database = `${DB_NAME}-${encodeURIComponent(user_id)}`
  if (
    (open_now && open_now.database !== database) ||
    (opening && opening.database !== database)
  )
    throw new Error('Reload chat after changing accounts')
  if (taken) throw new TakenError()
  if (open_now) return open_now
  const owner = current_user.value?.phoneNumber || undefined
  opening ??= { database, promise: open_explorer(token, database, owner) }
  try {
    open_now = await opening.promise
    claim(database)
    join_view(token)
    return open_now
  } finally {
    opening = null
  }
}

/** Pull the plan the page names onto the actor before Pi starts the turn. */
export const load_plan = async (remote, target) => {
  const args = target.endsWith('.md') ? ['fetch', target] : ['load', target]
  const result = await remote.exec(['/usr/local/bin/realness', ...args], {}, {})
  if (!result.ok || result.value.exitCode !== 0)
    throw new Error(`Could not load ${target}`)
}

/**
 * The plan loads before the turn's first command, so a question that runs no
 * command answers from the model and the page with no actor.
 * @template {{ exec: Function }} T
 * @param {T} remote
 * @returns {T & { defer: (target: string) => void }}
 */
export const lazy_load = remote => {
  const run = remote.exec
  let pending = /** @type {string | null} */ (null)
  let loaded = Promise.resolve()
  const lazy = /** @type {T & { defer: (target: string) => void }} */ (remote)
  lazy.defer = target => {
    pending = target
  }
  lazy.exec = async (command, options, context) => {
    if (pending) {
      const loading = load_plan({ exec: run }, pending)
      pending = null
      loaded = loading.catch(() => {})
      await loading
    } else await loaded
    return run(command, options, context)
  }
  return lazy
}

/** @param {{ text: string, load?: string | null, token: () => Promise<string>, user_id: string, on_delta?: (text: string) => void, on_thinking?: (text: string) => void }} turn */
export const ask = async turn => {
  const reply = await owned(() => answer(turn))
  share()
  if (open_now) return_turn(open_now.remote)
  return reply
}

/**
 * G6: after a turn, the actor returns what changed to quarantine, so a cloud
 * chat edit reaches the Mac. It runs beside the reply, never before it.
 * A chat with no actor made no cloud edits, so it starts none.
 * @param {{ exec: Function, actor?: string }} remote
 */
export const return_turn = remote => {
  if (!remote.actor) return undefined
  return remote.exec(
    [
      '/usr/local/bin/node',
      '/usr/local/lib/realness/tools/cli/bin/actor.js',
      'return',
      '--json'
    ],
    {},
    {}
  )
}

/**
 * Hear the writer's transcript after each of its commits, while this tab reads.
 * @param {(messages: Array<{ role: string, text: string }>) => void} follower
 */
export const follow = follower => {
  followers.add(follower)
  return () => followers.delete(follower)
}

/** Tell read-only tabs the log moved; they read it themselves. */
const share = () => {
  if (!open_now) return
  channel?.postMessage({ committed: open_now.database })
  local_moved = true
  void publish()
}

/** Read the log without claiming it and hand the transcript to followers. */
const reread = async database => {
  const pi = await durable()
  const storage = await pi.BrowserHtmlStorage.readOnly(
    database,
    database,
    undefined
  )
  try {
    const lines = to_lines(
      since_gap(await pi.readTranscript(storage, pi.BACKGROUND_CONTEXT))
    )
    if (taken) for (const follower of followers) follower(lines)
  } finally {
    await storage.close(pi.BACKGROUND_CONTEXT)
  }
}

/**
 * A conversation watch listener that hands on what each streamed partial adds:
 * its new text and thinking. A new answer or attempt starts over.
 * @param {(text: string) => void} on_delta
 * @param {(text: string) => void} on_thinking
 */
export const stream_partials = (on_delta, on_thinking) => {
  let shown = { text: '', thinking: '' }
  return call => {
    if (call.kind !== 'value') return Promise.resolve()
    const message = call.value.docs?.['pi.live']?.generation?.message
    const now = {
      text: parts(message?.content ?? [], 'text'),
      thinking: trace_of(message?.content ?? [])
    }
    const added = key =>
      now[key].startsWith(shown[key])
        ? now[key].slice(shown[key].length)
        : now[key]
    const thinking = added('thinking')
    const text = added('text')
    if (thinking) on_thinking(thinking)
    if (text) on_delta(text)
    shown = now
    return Promise.resolve()
  }
}

/** @param {{ text: string, load?: string | null, token: () => Promise<string>, user_id: string, on_delta?: (text: string) => void, on_thinking?: (text: string) => void }} turn */
const answer = async ({
  text,
  load = null,
  token,
  user_id,
  on_delta = () => {},
  on_thinking = () => {}
}) => {
  const session = await explorer(token, user_id)
  const { pi, root } = session
  if (load) session.remote.defer(load)
  const stream = await root.watch(pi.BACKGROUND_CONTEXT)
  stream.start(stream_partials(on_delta, on_thinking))
  starting = () => on_thinking(`\n\n${STARTING_TEXT}\n\n`)
  try {
    const submission = await root.submit(
      { type: 'input', content: text },
      pi.BACKGROUND_CONTEXT
    )
    await submission.wait(pi.BACKGROUND_CONTEXT)
  } finally {
    starting = () => {}
    await stream.stop()
  }
  const view = await root.watch(pi.BACKGROUND_CONTEXT)
  try {
    const run_failure = view.value.docs?.['pi.live']?.runFailure
    const failed = run_failure
      ? run_failure.detail || run_failure.reason
      : assistant_failure(view.value.entries)
    if (failed) throw new Error(String(failed))
    const latest = view.value.entries.findLast(entry => assistant_text(entry))
    const line = to_lines(
      view.value.entries.flatMap(entry => entry.model ?? [])
    ).at(-1)
    const reply = {
      text: latest ? assistant_text(latest) : '',
      ...(line?.thinking ? { thinking: line.thinking } : {})
    }
    void keep_session(session)
    return reply
  } finally {
    await view.stop()
  }
}

/** d9: after a turn, the chat sits in `vault/Sessions/` where `remember` reads. */
const keep_session = async session => {
  try {
    const saved = await save_chat_session(session, {
      owner: current_user.value?.phoneNumber ?? undefined
    })
    if (saved)
      console.info(
        `chat session: ${saved.turns} turns, ${saved.bytes} bytes sent to ${saved.path}`
      )
  } catch (error) {
    console.warn('chat session not saved', error)
  }
}

/** d9: a hidden or shown tab saves too, so no turn waits on the write. */
const save_on_leave = () => {
  if (document.visibilityState === 'hidden' && open_now) keep_session(open_now)
}
document.addEventListener('visibilitychange', save_on_leave)
window.addEventListener('pagehide', () => {
  if (open_now) keep_session(open_now)
})

/**
 * Run against the log, turning a lost pen into TakenError.
 * @template T
 * @param {() => Promise<T>} work
 */
const owned = async work => {
  try {
    return await work()
  } catch (error) {
    throw await lost(error)
  }
}

/** @type {string | null} */
let fresh_note = null
const NOTE_CLIP = 400
const clip = text =>
  text.length > NOTE_CLIP ? `${text.slice(0, NOTE_CLIP)}…` : text

/** The pointer a fresh session starts with: where the old one lives and how it ended. */
const gap_note = (messages, at) => {
  const last_user = messages.findLast(message => message.role === 'user')
  const last_reply = messages.findLast(
    message => message.role === 'assistant' && parts(message.content, 'text')
  )
  const lines = [
    `This session continues the previous chat, last active ${new Date(at).toISOString()}.`,
    'Use the remember tool first to find where the work stands: search the last request, or the project it names.'
  ]
  if (last_user)
    lines.push(`Last request: ${clip(parts(last_user.content, 'text'))}`)
  if (last_reply)
    lines.push(`Last reply: ${clip(parts(last_reply.content, 'text'))}`)
  return lines.join('\n')
}

/**
 * Start a new session when the last message is older than the gap. The old
 * session stays in `vault/Sessions/`, where `remember` reads.
 * @param {Explorer} session
 * @param {number} [now]
 */
const start_fresh = async (
  { pi, root, storage, database },
  now = Date.now()
) => {
  const context = pi.BACKGROUND_CONTEXT
  const transcript = await pi.readTranscript(storage, context)
  const last = transcript
    .map(message => message.timestamp)
    .filter(time => typeof time === 'number')
    .at(-1)
  if (last === undefined || now - last < GAP_MS) return false
  fresh_note = gap_note(transcript, last)
  await root.reset(undefined, context)
  await root.waitForIdle(context)
  new_chat_session(database)
  return true
}

/** The recall note for a fresh session's first turn, or null. */
export const take_fresh_note = () => {
  const note = fresh_note
  fresh_note = null
  return note
}

/**
 * True when the chat sat quiet past the gap and now starts a new session.
 * @param {{ token: () => Promise<string>, user_id: string }} person
 */
export const fresh = person =>
  owned(async () => {
    const started = await start_fresh(
      await explorer(person.token, person.user_id)
    )
    if (started) share()
    return started
  })

/**
 * The messages after the last hour of quiet: the chat a person sees. None
 * once an hour has passed since the newest.
 * @template {{ timestamp?: number }} M
 * @param {M[]} messages
 * @param {number} [now]
 * @returns {M[]}
 */
const since_gap = (messages, now = Date.now()) => {
  let start = 0
  let last
  messages.forEach((message, index) => {
    if (typeof message.timestamp !== 'number') return
    if (last !== undefined && message.timestamp - last >= GAP_MS) start = index
    last = message.timestamp
  })
  if (last !== undefined && now - last >= GAP_MS) return []
  return messages.slice(start)
}

/**
 * A tab that only shows chat reads the log and follows the view; it takes
 * the pen at its first turn or command.
 * @param {string} user_id
 */
const read_only_history = async user_id => {
  if (!user_id) throw new Error('Explorer needs a signed-in user')
  const database = `${DB_NAME}-${encodeURIComponent(user_id)}`
  const pi = await durable()
  const storage = await pi.BrowserHtmlStorage.readOnly(
    database,
    database,
    undefined
  )
  try {
    return to_lines(since_gap(await read_log(storage, pi.BACKGROUND_CONTEXT)))
  } finally {
    await storage.close(pi.BACKGROUND_CONTEXT)
  }
}

/** @param {{ token: () => Promise<string>, user_id: string }} person */
export const history = person => owned(() => read_history(person))

/** @param {{ token: () => Promise<string>, user_id: string }} person */
const read_history = async ({ token, user_id }) => {
  if (!open_now && !taken) return read_only_history(user_id)
  const session = await explorer(token, user_id)
  if (await start_fresh(session)) share()
  return to_lines(
    since_gap(await read_log(session.storage, session.pi.BACKGROUND_CONTEXT))
  )
}

/**
 * The text of one kind of content part.
 * @param {string | Array<{ type: string, text?: string, thinking?: string }>} content
 * @param {'text' | 'thinking'} type
 */
const parts = (content, type) => {
  if (typeof content === 'string') return type === 'text' ? content : ''
  return content
    .filter(part => part.type === type)
    .map(part => part[type])
    .join('')
}

const ARGS_LIMIT = 160

/**
 * A step's thinking and its tool calls, in order: `→ page {"action":"read"}`.
 * @param {string | Array<{ type: string, thinking?: string, name?: string, arguments?: unknown }>} content
 */
const trace_of = content => {
  if (typeof content === 'string') return ''
  return content
    .map(part => {
      if (part.type === 'thinking') return part.thinking ?? ''
      if (part.type !== 'toolCall') return ''
      const json = JSON.stringify(part.arguments ?? {})
      const shown =
        json.length > ARGS_LIMIT ? `${json.slice(0, ARGS_LIMIT)}…` : json
      return `\n→ ${part.name} ${shown}\n`
    })
    .join('')
}

/**
 * User and assistant lines. Reasoning and tool calls from a step with no text
 * carry forward to the next reply.
 * @param {Array<{ role: string, content: string | Array<{ type: string, text?: string, thinking?: string }>, toolName?: string, isError?: boolean, timestamp?: number }>} messages
 */
export const to_lines = messages => {
  let carried = ''
  return messages.flatMap(message => {
    if (message.role === 'toolResult') {
      carried += `← ${message.toolName}${message.isError ? ' failed' : ''}\n`
      return []
    }
    if (message.role !== 'user' && message.role !== 'assistant') return []
    const text = parts(message.content, 'text')
    if (message.role === 'user') {
      carried = ''
      return text ? [{ role: 'user', text }] : []
    }
    const thinking = carried + trace_of(message.content)
    if (!text) {
      carried = thinking
      return []
    }
    carried = ''
    return [
      {
        role: 'assistant',
        text,
        ...(thinking ? { thinking } : {}),
        ...(typeof message.timestamp === 'number'
          ? { at: message.timestamp }
          : {})
      }
    ]
  })
}

/** @param {{ name: string, args: string, token: () => Promise<string>, user_id: string }} input */
export const command = async input => {
  const reply = await owned(() => run_command(input))
  share()
  return reply
}

/** @param {{ name: string, args: string, token: () => Promise<string>, user_id: string }} input */
const run_command = async ({ name, args, token, user_id }) => {
  const { pi, root, harness, database } = await explorer(token, user_id)
  const context = pi.BACKGROUND_CONTEXT
  if (name === 'stop') {
    await root.abort(context)
    return { text: 'Stopped' }
  }
  if (name === 'new') {
    await root.abort(context)
    await root.reset(undefined, context)
    await root.waitForIdle(context)
    new_chat_session(database)
    return { text: 'New session' }
  }
  if (name === 'compact') {
    const task = await root.compact(args || undefined, context)
    const result = await harness.waitForTask(task, context)
    if (result.status !== 'completed')
      throw new Error('Compaction did not complete')
    return { text: 'Context compacted' }
  }
  if (name === 'upstream') return adopt_upstream(root, pi, context)
  if (name === 'model') {
    if (args && args !== 'house' && args !== 'realness-proxy/house')
      throw new Error('Browser chat currently supports house')
    return { text: 'Model: house', models: ['house'] }
  }
  if (name === 'thinking') {
    if (args && args !== 'off')
      throw new Error('Explorer does not support thinking levels')
    return { text: 'Thinking: off' }
  }
  throw new Error(`Unknown browser command: ${name}`)
}

/** Count the opening lines two conversations share. */
const shared = (theirs, ours) => {
  let index = 0
  while (
    index < theirs.length &&
    index < ours.length &&
    theirs[index].role === ours[index].role &&
    theirs[index].text === ours[index].text
  )
    index++
  return index
}

/** The other device's conversation: the live one, else the branch's parent. */
const source = async (pi, storage, context) => {
  if (other.writer) return other
  const branch = await pi.findLatestKind(storage, [BRANCH], context)
  if (!branch) return null
  return {
    writer: branch.data.parent,
    lines: branch.data.lines ?? branch.data.upstream ?? []
  }
}

/** Append the other device's lines this conversation lacks, once, as one note. */
const adopt_upstream = async (root, pi, context) => {
  const { storage } = /** @type {Explorer} */ (open_now)
  const from = await source(pi, storage, context)
  if (!from?.lines.length) return { text: 'Nothing upstream' }
  const ours = to_lines((await root.context(context)).messages)
  const read = await pi.findLatestKind(storage, [UPSTREAM], context)
  const start = Math.max(
    shared(from.lines, ours),
    read?.data?.parent === from.writer ? (read.data.read ?? 0) : 0
  )
  const lines = from.lines.slice(start)
  if (!lines.length) return { text: 'Nothing upstream' }
  const submission = await root.submit(
    {
      type: 'write',
      entry: {
        kind: UPSTREAM,
        data: { parent: from.writer, read: from.lines.length },
        model: [
          {
            role: 'user',
            content: upstream_note(lines),
            timestamp: Date.now()
          }
        ]
      }
    },
    context
  )
  await submission.wait(context)
  return { text: `Read ${lines.length} upstream lines` }
}

export const stop = async () => {
  if (opening) await opening.promise
  if (!open_now) return
  await open_now.root.abort(open_now.pi.BACKGROUND_CONTEXT)
}

export const close = async () => {
  if (opening) await opening.promise
  if (!open_now) return
  const session = open_now
  await session.harness.close(session.pi.BACKGROUND_CONTEXT)
  await session.remote.cleanup()
  await session.storage.close(session.pi.BACKGROUND_CONTEXT)
  open_now = null
}

/** Forget ownership state between tests and sign-outs. */
export const reset_owner = () => {
  channel?.close()
  channel = null
  viewing?.abort()
  viewing = null
  view_token = null
  seen = { writer: null, tail: 0 }
  published = 0
  local_moved = false
  upstream_lines = []
  other = { writer: null, lines: [] }
  taken = false
  watchers.clear()
  followers.clear()
}
