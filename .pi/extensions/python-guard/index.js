import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const python_markers = ['pyproject.toml', 'requirements.txt', 'setup.py']
const shell_prefixes = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{'])
const wrappers = new Set([
  'env',
  'sudo',
  'command',
  'exec',
  'nohup',
  'time',
  'nice',
  'stdbuf',
  'xargs',
  'ionice',
  'timeout',
  'flock',
  'nsenter'
])
const wrapper_arg_options = {
  sudo: new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U', '-r', '-t']),
  env: new Set(['-u', '--unset', '-C', '--chdir']),
  xargs: new Set(['-I', '-L', '-n', '-P', '-s', '-d', '-E', '-a', '-R']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  nice: new Set(['-n', '--adjustment']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  ionice: new Set(['-c', '-n', '-p']),
  flock: new Set(['-w', '-E']),
  nsenter: new Set(['-t', '--target', '-S', '-G'])
}
const guard_reason =
  'Blocked by python guard: this workspace runs on Node/npm and has no Python project marker. Use node instead of python, python3, pip, or venv. To change text in a file, use the edit tool with exact oldText and newText; batch many files in one codemode script. Prefix the command with PYTHON_GUARD_ALLOW=1 when Python is needed.'
const allow_pattern = /^PYTHON_GUARD_ALLOW=(1|true|yes)$/i

/** True when a command opts out of the guard with PYTHON_GUARD_ALLOW=1. @param {string} command */
export function python_allowed(command) {
  if (typeof command !== 'string' || command.length === 0) return false
  return tokenize_shell(command).some(token => token.type === 'word' && allow_pattern.test(token.value))
}

function is_python_command(token) {
  const base = basename(token.replace(/\\/g, '/')).toLowerCase()
  return (
    /^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/.test(base) ||
    /^pip(?:\d+(?:\.\d+)*)?(?:\.exe)?$/.test(base) ||
    /^virtualenv(?:\.exe)?$/.test(base) ||
    /^venv(?:\.exe)?$/.test(base)
  )
}

function is_venv_activation(token) {
  const normalized = token.replace(/\\/g, '/').toLowerCase()
  return (
    /(^|\/)\.?venv\/(bin|scripts)\/activate(\.\w+)?$/.test(normalized) ||
    /(^|\/)(bin|scripts)\/activate$/.test(normalized)
  )
}

function tokenize_shell(command) {
  const tokens = []
  let word = ''
  let quote = null
  let i = 0
  const push_word = () => {
    if (word.length > 0) {
      tokens.push({ type: 'word', value: word })
      word = ''
    }
  }
  while (i < command.length) {
    const c = command[i]
    if (quote === "'") {
      if (c === "'") quote = null
      else word += c
      i++
      continue
    }
    if (quote === '"') {
      if (c === '"') {
        quote = null
        i++
        continue
      }
      if (c === '\\' && i + 1 < command.length) {
        word += command[i + 1]
        i += 2
        continue
      }
      if (c === '`') {
        const end = command.indexOf('`', i + 1)
        if (end !== -1) {
          push_word()
          tokens.push({ type: 'op', value: '(' })
          tokens.push(...tokenize_shell(command.slice(i + 1, end)))
          tokens.push({ type: 'op', value: ')' })
          i = end + 1
          continue
        }
      }
      word += c
      i++
      continue
    }
    if (c === "'") {
      quote = "'"
      i++
      continue
    }
    if (c === '"') {
      quote = '"'
      i++
      continue
    }
    if (c === '\\' && i + 1 < command.length) {
      word += command[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      push_word()
      const end = command.indexOf('`', i + 1)
      if (end !== -1) {
        tokens.push({ type: 'op', value: '(' })
        tokens.push(...tokenize_shell(command.slice(i + 1, end)))
        tokens.push({ type: 'op', value: ')' })
        i = end + 1
        continue
      }
      i++
      continue
    }
    if (c === '$' && command[i + 1] === '(') {
      push_word()
      tokens.push({ type: 'op', value: '(' })
      i += 2
      continue
    }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '\n' || c === '\r') {
      push_word()
      if ((c === '|' || c === '&') && command[i + 1] === c) {
        tokens.push({ type: 'op', value: c + c })
        i += 2
        continue
      }
      tokens.push({ type: 'op', value: c })
      i++
      continue
    }
    if (c === '<' || c === '>') {
      push_word()
      let op = c
      i++
      if (command[i] === c) {
        op += c
        i++
      }
      if (command[i] === '&') {
        op += '&'
        i++
      }
      tokens.push({ type: 'op', value: op })
      continue
    }
    if (c === ' ' || c === '\t') {
      push_word()
      i++
      continue
    }
    if (c === '#' && word.length === 0) {
      while (i < command.length && command[i] !== '\n') i++
      continue
    }
    word += c
    i++
  }
  push_word()
  return tokens
}

function skip_wrapper(words, index, name) {
  let i = index + 1
  const arg_options = wrapper_arg_options[name]
  let skip_timeout_duration = name === 'timeout' || name === 'flock'
  while (i < words.length) {
    const word = words[i]
    if (word === '--') {
      i++
      break
    }
    if (word.startsWith('-') && word !== '-') {
      i++
      if (arg_options && arg_options.has(word) && i < words.length) i++
      continue
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      i++
      continue
    }
    if (skip_timeout_duration) {
      skip_timeout_duration = false
      i++
      continue
    }
    break
  }
  return i
}

function segment_invokes_python(words, depth) {
  if (depth > 8) return false
  let i = 0
  while (i < words.length) {
    const word = words[i]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || shell_prefixes.has(word)) {
      i++
      continue
    }
    if (wrappers.has(word)) {
      i = skip_wrapper(words, i, word)
      continue
    }
    break
  }
  if (i >= words.length) return false
  const command = words[i]
  if (is_python_command(command)) return true
  const base = basename(command.replace(/\\/g, '/')).toLowerCase()
  if (['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish'].includes(base)) {
    for (let j = i + 1; j < words.length; j++) {
      if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[j]) && j + 1 < words.length) {
        if (command_invokes_python(words[j + 1], depth + 1)) return true
      }
    }
  }
  if (base === 'limactl' && words[i + 1] === 'shell') {
    const rest = words.indexOf('--', i)
    if (rest !== -1 && segment_invokes_python(words.slice(rest + 1), depth + 1)) return true
  }
  if (base === 'eval' && i + 1 < words.length) {
    if (command_invokes_python(words.slice(i + 1).join(' '), depth + 1)) return true
  }
  if (base === 'source' || base === '.') {
    for (let j = i + 1; j < words.length; j++) {
      if (is_venv_activation(words[j])) return true
    }
  }
  return false
}

function command_invokes_python(command, depth = 0) {
  if (typeof command !== 'string' || command.length === 0) return false
  const tokens = tokenize_shell(command)
  let segment = []
  const check_segment = () => {
    if (segment.length > 0 && segment_invokes_python(segment, depth)) return true
    segment = []
    return false
  }
  for (const token of tokens) {
    if (token.type === 'word') segment.push(token.value)
    else if (check_segment()) return true
  }
  return check_segment()
}

/**
 * The folder a command's first Python call runs in, after its `cd` steps; null when it calls no Python.
 * @param {string} command
 * @param {string} cwd
 */
export function python_dir(command, cwd) {
  let dir = cwd
  let segment = []
  const step = () => {
    const words = segment
    segment = []
    if (words[0] === 'cd') {
      const target = (words[1] ?? '~').replace(/^~(?=\/|$)/, homedir())
      dir = resolve(dir, target)
      return false
    }
    return words.length > 0 && segment_invokes_python(words, 0)
  }
  for (const token of tokenize_shell(command)) {
    if (token.type === 'word' && /\.py$/.test(token.value) && ['>', '>>'].includes(segment.at(-1))) return dir
    if (token.type === 'word') segment.push(token.value)
    else if (token.value === '>' || token.value === '>>') segment.push(token.value)
    else if (step()) return dir
  }
  return step() ? dir : null
}

/** True when the folder or a parent holds a Python project marker. @param {string} dir */
export async function has_python_marker(dir) {
  for (let at = dir; ; at = dirname(at)) {
    for (const name of python_markers) {
      try {
        await access(join(at, name))
        return true
      } catch {}
    }
    if (at === dirname(at)) return false
  }
}

function is_bash_tool(name) {
  return name === 'bash' || name === 'Bash'
}

function is_guard_blocked_result(message) {
  if (!message || !message.isError) return false
  const text = Array.isArray(message.content)
    ? message.content.map(part => (part && part.type === 'text' ? part.text : '')).join('\n')
    : typeof message.content === 'string'
      ? message.content
      : ''
  return text.includes('Blocked by python guard')
}

function collect_session_commands(ctx, blocked_ids) {
  const commands = new Map()
  let entries = []
  try {
    entries = ctx.sessionManager.getBranch() ?? ctx.sessionManager.getEntries() ?? []
  } catch {
    return commands
  }
  const arguments_by_id = new Map()
  for (const entry of entries) {
    const message = entry && entry.message
    if (!message || message.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (!part || part.type !== 'toolCall' || !is_bash_tool(part.name)) continue
      const command = part.arguments && typeof part.arguments.command === 'string' ? part.arguments.command : null
      if (command) arguments_by_id.set(part.id, command)
    }
  }
  for (const entry of entries) {
    const message = entry && entry.message
    if (!message || message.role !== 'toolResult') continue
    if (is_bash_tool(message.toolName) && !is_guard_blocked_result(message)) {
      const command = arguments_by_id.get(message.toolCallId)
      if (command && !blocked_ids.has(message.toolCallId)) commands.set(message.toolCallId, command)
    }
    if (message.nestedCalls && Array.isArray(message.nestedCalls.calls)) {
      for (const call of message.nestedCalls.calls) {
        if (!call || !is_bash_tool(call.name) || call.status === 'unfinished') continue
        const command = call.arguments && typeof call.arguments.command === 'string' ? call.arguments.command : null
        if (!command) continue
        const id = `${message.toolCallId}:${call.id}`
        if (call.error && call.error.includes('Blocked by python guard')) continue
        if (!blocked_ids.has(id) && !blocked_ids.has(call.id)) commands.set(id, command)
      }
    }
  }
  return commands
}

export default function (pi) {
  const executed = new Map()
  const blocked_ids = new Set()
  const warned_ids = new Set()

  pi.on('tool_call', async (event, ctx) => {
    if (!is_bash_tool(event.toolName)) return undefined
    const command = event.input && typeof event.input.command === 'string' ? event.input.command : ''
    const dir = python_dir(command, ctx.cwd)
    if (python_allowed(command)) return undefined
    if (!dir) return undefined
    if (await has_python_marker(dir)) return undefined
    blocked_ids.add(event.toolCallId)
    return { block: true, reason: guard_reason }
  })

  pi.on('tool_result', async (event, ctx) => {
    if (!is_bash_tool(event.toolName)) return undefined
    const command = event.input && typeof event.input.command === 'string' ? event.input.command : null
    if (!command) return undefined
    executed.set(event.toolCallId, command)
    return undefined
  })

  pi.on('agent_before_settle', async (event, ctx) => {
    const candidates = new Map(executed)
    for (const [id, command] of collect_session_commands(ctx, blocked_ids)) {
      candidates.set(id, command)
    }
    const marker_by_cwd = new Map()
    const violations = []
    for (const [id, command] of candidates) {
      if (warned_ids.has(id) || python_allowed(command)) continue
      const dir = python_dir(command, ctx.cwd)
      if (!dir) continue
      let has_marker = marker_by_cwd.get(dir)
      if (has_marker === undefined) {
        has_marker = await has_python_marker(dir)
        marker_by_cwd.set(dir, has_marker)
      }
      if (has_marker) continue
      warned_ids.add(id)
      violations.push({ id, command })
    }
    if (violations.length === 0) return undefined
    const listed = violations
      .slice(0, 5)
      .map(item => `- ${item.command.replace(/\s+/g, ' ').slice(0, 240)}`)
      .join('\n')
    const content = `A Python command ran without a Python project marker in this workspace:\n${listed}\nThis workspace runs on Node/npm. Redo that work with node and do not use python, python3, pip, or venv.`
    return {
      entries: [
        ...event.entries,
        {
          type: 'custom_message',
          customType: 'python-guard',
          content,
          display: false
        }
      ],
      continue: true
    }
  })
}
