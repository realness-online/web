/**
 * Chat bridge: the browser chat talks to the terminal's running Pi.
 *
 * A hosted actor runs one Pi, in its terminal. `realness-chat` connects to this
 * socket, writes one JSON line `{"message": "..."}`, and reads JSON lines back:
 * `{"type":"delta","text":...}`, then `{"type":"done"}` or `{"type":"error"}`.
 * The message becomes a turn in the terminal's own session, so both views
 * share one conversation. Nothing starts a Pi per message.
 *
 * `{"watch": true}` instead keeps the socket open as a view of the session:
 * `history` first, then `user`, `assistant`, `delta`, `assistant_end`, and
 * `working` for every turn, typed in the TUI or sent from the GUI.
 *
 * Inert outside a hosted guest, and in Pis without a UI (loops, RPC).
 */
import { execFile } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { append_handover, handover_receipt, read_handover } from './handover.js'
import { as_skill_command, skill_names } from '../skill-alias/index.js'
import { gap_ms, gap_note, idle_ms } from '../session-gap/index.js'

const SOCKET = '/run/realness/pi-chat.sock'
const CHAT_PROMPT = '/usr/local/share/realness-chat.md'
const MAX_LINE = 16384

const send = (socket, value) => {
  if (!socket.destroyed) socket.write(JSON.stringify(value) + '\n')
}

const finish = (socket, value) => {
  send(socket, value)
  socket.end()
}

/** Plain text of a user or assistant message; tools and thinking drop out. */
export function text_of(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(part => part?.type === 'text')
    .map(part => part.text)
    .join('')
}

/** The thinking text of a message, if it has any. */
export function thinking_of(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  return content
    .filter(part => part?.type === 'thinking')
    .map(part => part.thinking ?? part.text ?? '')
    .join('')
}

const ARGS_LIMIT = 160

/** One tool call as a Thinking line: `→ page {"action":"read"}`. */
export function tool_start_line(name, args) {
  const json = args === undefined ? '' : JSON.stringify(args)
  const shown = json.length > ARGS_LIMIT ? `${json.slice(0, ARGS_LIMIT)}…` : json
  return `→ ${name}${shown ? ` ${shown}` : ''}\n`
}

/** A finished tool call as a Thinking line, with its time or failure. */
export function tool_end_line(name, duration_ms, is_error) {
  const time = typeof duration_ms === 'number' ? ` ${(duration_ms / 1000).toFixed(1)} s` : ''
  return `← ${name}${time}${is_error ? ' failed' : ''}\n`
}

/** The conversation as a GUI shows it: user and assistant text, in order, tool calls in Thinking. */
export function history_of(entries) {
  const out = []
  const calls = new Map()
  let trace = ''
  for (const entry of entries ?? []) {
    const message = entry?.type === 'message' ? entry.message : null
    const role = message?.role
    if (role === 'toolResult') {
      const name = message.toolName ?? calls.get(message.toolCallId)?.name ?? 'tool'
      trace += tool_start_line(name, calls.get(message.toolCallId)?.arguments)
      trace += tool_end_line(name, undefined, message.isError)
      continue
    }
    if (role !== 'user' && role !== 'assistant') continue
    if (role === 'user') trace = ''
    const text = text_of(message)
    const thinking = role === 'assistant' ? trace + thinking_of(message) : ''
    if (role === 'assistant') {
      trace = ''
      for (const part of message.content ?? []) if (part?.type === 'toolCall') calls.set(part.id, part)
    }
    if (text.trim() || thinking.trim()) out.push({ role, text, ...(thinking.trim() ? { thinking } : {}) })
  }
  return out
}

/**
 * Wire the bridge into one Pi. Returns the server so tests can close it.
 * @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi
 * @param {{ socket_path: string, chat_prompt?: string | null, handover_path?: string }} options
 */
/**
 * A shell command that only prints text: `cat` of a heredoc, `echo`, or
 * `printf`, with no redirect, pipe, or second command. In a chat turn that
 * text would reach the terminal and never the browser.
 * @param {unknown} command
 */
export const prints_only = command => {
  if (typeof command !== 'string') return false
  const text = command.trim()
  const heredoc = /^cat\s*<<-?\s*(['"]?)(\w+)\1[ \t]*\n[\s\S]*\n[ \t]*\2$/.exec(text)
  if (heredoc) return true
  if (!/^(echo|printf)\s/.test(text)) return false
  return !/[|;&<>`]|\$\(/.test(text.replace(/'[^']*'|"(?:[^"\\$`]|\\.)*"/g, ''))
}

const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
/** Registered so `new` runs with a command context; session replacement is command-only. */
const NEW_SESSION_COMMAND = 'realness-chat-new'
const HANDOVER_COMMAND = 'realness-chat-handover'
const HANDOVER_PATH = '/realness/.handover/log.json'

const model_name = model => (model ? `${model.provider}/${model.id}` : 'none')

/** Event footer-filter emits with the footer's values. */
const FOOTER_EVENT = 'footer:parts'

const PAGE_WAIT_MS = 20_000

const PAGE_TOOL = {
  name: 'page',
  label: 'Page',
  description:
    'Read or save items on the Realness page the person has open. The page is the database: every item is ' +
    'HTML microdata with an itemid. read returns the item as its microdata fields; for a thought, its posters ' +
    "and statements. save copies the item into the person's vault as the page shows it, posters as SVG, and " +
    'returns the vault paths.',
  promptSnippet: 'Read or save items from the Realness page the person has open',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['read', 'save'] },
      itemid: { type: 'string', description: 'The itemid, as in page context: /+person/thoughts/<start>' }
    },
    required: ['action', 'itemid']
  }
}

const PRINT_REASON = 'This is a chat turn. The browser never sees tool output; write this text in your reply instead.'

/** Pull one named plan, or its folder, from sync before Pi starts the turn. */
const refresh_plan = target =>
  new Promise((resolve, reject) => {
    const args = target.endsWith('.md') ? ['fetch', target] : ['load', target]
    execFile('realness', args, { timeout: 120_000 }, (error, _stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolve()
    })
  })

export function bridge(pi, { socket_path, chat_prompt = null, handover_path = HANDOVER_PATH, load = refresh_plan }) {
  /** @type {any} */
  let ctx = null
  /** The browser waiting on the current chat turn, if any. */
  let active = null
  /** Set between sendUserMessage and the turn's start. */
  let starting = false
  /** Set while a chat request pulls its plan from sync. */
  let loading = false
  /** The last model error in the current chat turn, e.g. a spent quota. */
  let failure = null
  let trace = ''
  /** Sockets viewing the session. */
  const watchers = new Set()
  const broadcast = value => {
    for (const socket of watchers) send(socket, value)
  }

  /** Requests to the open page, by id, until it answers through the page command. */
  const page_waits = new Map()
  let page_count = 0
  const ask_page = (action, itemid) =>
    new Promise((resolve, reject) => {
      if (!watchers.size) return reject(new Error('No Realness page is open'))
      const id = String(++page_count)
      const timer = setTimeout(() => {
        page_waits.delete(id)
        reject(new Error('The page did not answer'))
      }, PAGE_WAIT_MS)
      timer.unref?.()
      page_waits.set(id, { resolve, reject, timer })
      broadcast({ type: 'page_request', id, action, itemid })
    })

  pi.registerTool?.({
    ...PAGE_TOOL,
    async execute(_id, params) {
      const result = await ask_page(params.action, params.itemid)
      return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result }
    }
  })

  pi.on('session_start', (_event, context) => {
    ctx = context
  })

  /** The footer as Pi last drew it; null until its first draw. */
  let footer = null
  pi.events.on(FOOTER_EVENT, parts => {
    footer = { type: 'footer', ...parts }
    broadcast(footer)
  })

  /** Sockets waiting on the new-session command. */
  const renewing = []
  pi.registerCommand(NEW_SESSION_COMMAND, {
    description: 'Start a new session for the browser chat',
    hidden: true,
    handler: async (_args, command_ctx) => {
      const waiting = renewing.splice(0)
      try {
        const { cancelled } = await command_ctx.newSession()
        for (const socket of waiting)
          finish(
            socket,
            cancelled ? { type: 'error', text: 'New session cancelled' } : { type: 'done', text: 'New session' }
          )
        if (!cancelled) broadcast({ type: 'history', messages: [] })
      } catch (error) {
        for (const socket of waiting)
          finish(socket, {
            type: 'error',
            text: error instanceof Error ? error.message : 'Pi could not start a session'
          })
      }
    }
  })

  const transfers = []
  pi.registerCommand(HANDOVER_COMMAND, {
    description: 'Continue the browser conversation in terminal Pi',
    hidden: true,
    handler: async (_args, command_ctx) => {
      const waiting = transfers.splice(0)
      if (!waiting.length) return
      try {
        const handover = read_handover(handover_path)
        let receipt = handover_receipt(command_ctx.sessionManager, handover.id)
        if (!receipt) {
          const result = await command_ctx.newSession({
            parentSession: command_ctx.sessionManager.getSessionFile?.(),
            setup: manager => append_handover(manager, handover),
            withSession: async replacement => {
              receipt = handover_receipt(replacement.sessionManager, handover.id)
            }
          })
          if (result.cancelled) throw new Error('Session handover cancelled')
        }
        if (!receipt) throw new Error('Pi did not load the browser conversation')
        for (const socket of waiting) finish(socket, { type: 'done', ...receipt })
        broadcast({ type: 'history', messages: history_of(ctx.sessionManager.getBranch()) })
      } catch (error) {
        for (const socket of waiting)
          finish(socket, { type: 'error', text: error instanceof Error ? error.message : 'Session handover failed' })
      }
    }
  })

  /** One command line from the browser: a reply, then the socket ends. */
  const commands = {
    handover: socket => {
      if (!ctx.isIdle() || active || starting)
        return finish(socket, { type: 'error', text: 'Stop Pi before handing over this session' })
      transfers.push(socket)
      pi.sendUserMessage(`/${HANDOVER_COMMAND}`, { expandPromptTemplates: true })
    },
    stop: socket => {
      if (ctx.isIdle()) return finish(socket, { type: 'done', text: 'Nothing to stop' })
      ctx.abort()
      finish(socket, { type: 'done', text: 'Stopped' })
    },
    new: socket => {
      if (!ctx.isIdle()) return finish(socket, { type: 'error', text: 'Stop Pi first' })
      renewing.push(socket)
      pi.sendUserMessage(`/${NEW_SESSION_COMMAND}`, { expandPromptTemplates: true })
    },
    compact: (socket, args) => {
      if (!ctx.isIdle()) return finish(socket, { type: 'error', text: 'Stop Pi first' })
      ctx.compact({
        customInstructions: args || undefined,
        onComplete: () => finish(socket, { type: 'done', text: 'Compacted' }),
        onError: error => finish(socket, { type: 'error', text: error?.message || 'Pi could not compact' })
      })
    },
    model: async (socket, args) => {
      const available = ctx.modelRegistry.getAvailable()
      if (!args) {
        const current = model_name(ctx.model)
        return finish(socket, {
          type: 'done',
          text: `Model: ${current}`,
          model: current,
          models: available.map(model_name)
        })
      }
      const [provider, id] = args.includes('/') ? args.split('/', 2) : [null, args]
      const model = available.find(m => m.id === id && (!provider || m.provider === provider))
      if (!model) return finish(socket, { type: 'error', text: `No model named ${args}` })
      if (!(await pi.setModel(model)))
        return finish(socket, { type: 'error', text: `${model_name(model)} has no sign-in` })
      finish(socket, { type: 'done', text: `Model: ${model_name(model)}`, model: model_name(model) })
    },
    commands: socket => {
      const list = (pi.getCommands?.() ?? []).map(command => ({
        name: command.name.replace(/^skill:/, ''),
        description: command.description ?? ''
      }))
      finish(socket, { type: 'done', text: `${list.length} commands`, commands: list })
    },
    page: (socket, args) => {
      let reply = null
      try {
        reply = JSON.parse(args)
      } catch {
        return finish(socket, { type: 'error', text: 'invalid page answer' })
      }
      const wait = page_waits.get(reply?.id)
      if (!wait) return finish(socket, { type: 'done', text: 'Already answered' })
      page_waits.delete(reply.id)
      clearTimeout(wait.timer)
      if (reply.error) wait.reject(new Error(reply.error))
      else wait.resolve(reply.result)
      finish(socket, { type: 'done', text: 'Answered' })
    },
    thinking: (socket, args) => {
      if (args) {
        if (!THINKING_LEVELS.includes(args))
          return finish(socket, { type: 'error', text: `Thinking is one of ${THINKING_LEVELS.join(', ')}` })
        pi.setThinkingLevel(args)
      }
      const level = pi.getThinkingLevel()
      finish(socket, { type: 'done', text: `Thinking: ${level}`, level })
    }
  }

  pi.on('before_agent_start', event => {
    if (!starting || !chat_prompt) return
    return { systemPrompt: `${event.systemPrompt}\n\n${chat_prompt}` }
  })

  pi.on('tool_call', event => {
    if (!active || event.toolName !== 'bash') return
    if (prints_only(/** @type {any} */ (event.input)?.command)) return { block: true, reason: PRINT_REASON }
  })

  pi.on('agent_start', () => {
    starting = false
    broadcast({ type: 'working', on: true })
  })

  pi.on('message_start', event => {
    const message = /** @type {any} */ (event.message)
    if (message?.role === 'user') broadcast({ type: 'user', text: text_of(message) })
    if (message?.role === 'assistant') broadcast({ type: 'assistant' })
  })

  pi.on('message_end', event => {
    const message = /** @type {any} */ (event.message)
    if (message?.role !== 'assistant') return
    const error = message.stopReason === 'error' ? message.errorMessage || 'Pi could not reply' : null
    const thinking = trace + thinking_of(message)
    trace = ''
    broadcast({
      type: 'assistant_end',
      text: text_of(message),
      ...(thinking ? { thinking } : {}),
      ...(error ? { error } : {})
    })
    if (active && error) failure = error
  })

  const trace_line = line => {
    trace += line
    if (active) send(active, { type: 'thinking', text: line })
    broadcast({ type: 'thinking', text: line })
  }

  pi.on('tool_execution_start', event => trace_line(tool_start_line(event.toolName, event.args)))

  pi.on('tool_execution_end', event => trace_line(tool_end_line(event.toolName, event.durationMs, event.isError)))

  pi.on('message_update', event => {
    const update = event.assistantMessageEvent
    if (update?.type === 'thinking_delta') {
      if (active) send(active, { type: 'thinking', text: update.delta })
      broadcast({ type: 'thinking', text: update.delta })
      return
    }
    if (update?.type !== 'text_delta') return
    if (active) send(active, { type: 'delta', text: update.delta })
    broadcast({ type: 'delta', text: update.delta })
  })

  pi.on('agent_settled', () => {
    broadcast({ type: 'working', on: false })
    if (!active) return
    send(active, failure ? { type: 'error', text: failure } : { type: 'done' })
    active.end()
    active = null
    failure = null
  })

  const server = createServer(socket => {
    let pending = ''
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('close', () => {
      if (active === socket) active = null
      watchers.delete(socket)
    })
    socket.on('data', chunk => {
      if (pending === null) return
      pending += chunk
      const end = pending.indexOf('\n')
      if (end < 0 && pending.length <= MAX_LINE) return
      const line = end < 0 ? pending : pending.slice(0, end)
      pending = null
      const fail = text => {
        send(socket, { type: 'error', text })
        socket.end()
      }
      let request
      try {
        request = JSON.parse(line)
      } catch {
        return fail('invalid message')
      }
      if (request?.watch === true) {
        if (!ctx) return fail('Pi is still starting')
        const show = () => {
          send(socket, { type: 'history', messages: history_of(ctx.sessionManager?.getBranch?.()) })
          if (!ctx.isIdle()) send(socket, { type: 'working', on: true })
          if (footer) send(socket, footer)
        }
        watchers.add(socket)
        const entries = ctx.sessionManager?.getBranch?.() ?? []
        const idle = idle_ms(entries)
        if (!active && !starting && !loading && ctx.isIdle() && idle !== null && idle >= gap_ms(ctx.model)) {
          const file = ctx.sessionManager?.getSessionFile?.() ?? null
          const note = gap_note(entries, file)
          starting = true
          ctx
            .newSession({
              parentSession: file,
              withSession: async fresh => {
                await fresh.sendMessage({ customType: 'session-gap', content: note, display: true })
              }
            })
            .then(() => {
              starting = false
              broadcast({ type: 'history', messages: [] })
            })
            .catch(() => {
              starting = false
              show()
            })
          return
        }
        show()
        return
      }
      if (typeof request?.command === 'string') {
        if (!ctx) return fail('Pi is still starting')
        const run = Object.hasOwn(commands, request.command) ? commands[request.command] : null
        if (!run) return fail(`Unknown command: ${request.command}`)
        const args = typeof request.args === 'string' ? request.args.trim() : ''
        return Promise.resolve(run(socket, args)).catch(error =>
          fail(error instanceof Error ? error.message : 'Pi refused the command')
        )
      }
      const message = request?.message
      if (line.length > MAX_LINE || typeof message !== 'string' || !message.trim()) return fail('invalid message')
      const target = request?.load === undefined ? '' : request.load
      if (typeof target !== 'string' || (request?.load !== undefined && (!target.trim() || target.length > MAX_LINE)))
        return fail('invalid load')
      if (!ctx) return fail('Pi is still starting')
      /** A skill typed in the chat box runs as it would in the terminal; other text stays text. */
      const skill = as_skill_command(message, skill_names(pi.getCommands?.() ?? []))
      const content = skill ?? message
      const options = skill ? { expandPromptTemplates: true } : {}
      const load_failed = error =>
        fail(`could not load ${target}: ${error instanceof Error ? error.message : String(error)}`)
      if (active || starting || loading || !ctx.isIdle()) {
        if (target) {
          load(target)
            .then(() => pi.sendUserMessage(content, { ...options, deliverAs: 'followUp' }))
            .catch(error =>
              send(socket, {
                type: 'error',
                text: `could not load ${target}: ${error instanceof Error ? error.message : String(error)}`
              })
            )
        } else pi.sendUserMessage(content, { ...options, deliverAs: 'followUp' })
        return finish(socket, { type: 'queued' })
      }
      active = socket
      failure = null
      const entries = ctx.sessionManager?.getBranch?.() ?? []
      const idle = idle_ms(entries)
      const stale = idle !== null && idle >= gap_ms(ctx.model)
      const begin = () => {
        starting = true
        const refused = error => {
          active = null
          starting = false
          fail(error instanceof Error ? error.message : 'Pi refused the message')
        }
        if (!stale) {
          try {
            pi.sendUserMessage(content, options)
          } catch (error) {
            refused(error)
          }
          return
        }
        const file = ctx.sessionManager?.getSessionFile?.() ?? null
        const note = gap_note(entries, file)
        ctx
          .newSession({
            parentSession: file,
            withSession: async fresh => {
              await fresh.sendMessage({ customType: 'session-gap', content: note, display: true })
              broadcast({ type: 'history', messages: [] })
              await fresh.sendUserMessage(content, options)
            }
          })
          .catch(refused)
      }
      if (!target) return begin()
      loading = true
      load(target)
        .then(() => {
          loading = false
          if (active !== socket || socket.destroyed) {
            if (active === socket) active = null
            return
          }
          begin()
        })
        .catch(error => {
          loading = false
          if (active === socket) active = null
          load_failed(error)
        })
      return
    })
  })

  rmSync(socket_path, { force: true })
  server.listen(socket_path)
  server.unref()
  return server
}

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
export default function (pi) {
  if (!process.stdout.isTTY) return
  let chat_prompt
  try {
    chat_prompt = readFileSync(CHAT_PROMPT, 'utf8').trim() || null
  } catch {
    return
  }
  bridge(pi, { socket_path: SOCKET, chat_prompt })
  process.on('exit', () => rmSync(SOCKET, { force: true }))
}
