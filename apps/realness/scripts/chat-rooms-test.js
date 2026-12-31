import { execFile as exec_file_callback } from 'node:child_process'
import {
  mkdir,
  readFile as read_file,
  writeFile as write_file
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { promisify } from 'node:util'
import { item_html, read_items } from '../lib/items.js'
import { artifacts_dir } from './lib/artifacts.js'
import { run_entry } from './lib/entry.js'

const exec_file = promisify(exec_file_callback)
const here = path.dirname(file_url_to_path(import.meta.url))
const ORIGIN = 'https://haight.realness.online'
const SESSION = 'haight'
const PROFILE = path.join(
  process.env.HOME ?? '',
  '.agent-browser/profiles/haight'
)
const TURN_MS = 300_000
const BUFFER = 16_777_216
const PANEL = '#chat-panel form[data-chat]'
const START_MS = 60_000

const CHAT_ID = `(() => {
  const key = Object.keys(localStorage).find(key => key.startsWith('realness.explorer.session.realness-explorer-'))
  return key ? JSON.parse(localStorage.getItem(key)).id : null
})()`

const browser = (...args) =>
  exec_file('agent-browser', ['--session', SESSION, ...args], {
    maxBuffer: BUFFER
  })

/** @param {string} script */
const evaluate = async script => {
  const { stdout } = await browser(
    'eval',
    `(async () => JSON.stringify(await ${script}))()`
  )
  return JSON.parse(JSON.parse(stdout.trim().split('\n').at(-1) ?? '"null"'))
}

const OPEN_CHAT = `(async () => {
  const app_url = name => performance.getEntriesByType('resource').map(entry => entry.name).filter(url => url.includes('/' + name)).at(-1) ?? '/' + name
  const preference = await import(app_url('src/app/utils/preference.js'))
  preference.home_view.value = 'chat-thoughts'
  window.__chat_calls = []
  const fetch_before = window.fetch
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url
    window.__chat_calls.push({ url, method: init?.method ?? 'GET' })
    return fetch_before(input, init)
  }
  return true
})()`

const LAST_TURN = `(async () => {
  const app_url = name => performance.getEntriesByType('resource').map(entry => entry.name).filter(url => url.includes('/' + name)).at(-1) ?? '/' + name
  const { current_user } = await import(app_url('src/app/utils/serverless.js'))
  const pi = await import(app_url('pi-durable.browser.js'))
  const database = 'realness-explorer-' + encodeURIComponent(current_user.value.uid)
  const storage = await pi.BrowserHtmlStorage.readOnly(database, database, undefined)
  const messages = await pi.readTranscript(storage, pi.BACKGROUND_CONTEXT)
  await storage.close(pi.BACKGROUND_CONTEXT)
  const turn = messages.slice(messages.findLastIndex(message => message.role === 'user'))
  const parts = (message, type) => Array.isArray(message.content) ? message.content.filter(part => part.type === type) : []
  const results = turn.filter(message => message.role === 'toolResult')
  return {
    calls: turn.flatMap(message => parts(message, 'toolCall')).map(call => ({
      name: call.name,
      args: call.arguments,
      failed: Boolean(results.find(result => result.toolCallId === call.id)?.isError)
    })),
    reply: turn.filter(message => message.role === 'assistant').flatMap(message => parts(message, 'text')).map(part => part.text).join(''),
    fetched: window.__chat_calls
  }
})()`

/** A turn started an actor when it asked the actor routes to start or run. */
export const used_actor = fetched =>
  fetched.some(
    ({ url, method }) =>
      /\/v1\/actors/.test(url) && (method === 'POST' || /\/exec/.test(url))
  )

/**
 * What a case's turn got wrong; empty when it passed.
 * @param {Record<string, string>} expected
 * @param {{ calls: Array<{ name: string, args: Record<string, unknown>, failed: boolean }>, reply: string, fetched: Array<{ url: string, method: string }> }} turn
 */
export const judge = (expected, turn) => {
  const wrong = []
  const found = turn.calls.find(
    call =>
      call.name === expected.tool &&
      JSON.stringify(call.args).includes(expected.path)
  )
  if (!found) wrong.push(`no ${expected.tool} of ${expected.path}`)
  else if (found.failed)
    wrong.push(`${expected.tool} of ${expected.path} failed`)
  if (expected.room === 'tab' && used_actor(turn.fetched))
    wrong.push('started an actor')
  if (expected.opfs === 'match') {
    const asks = turn.fetched.filter(entry => entry.url.includes(expected.path))
    if (!asks.some(entry => entry.method === 'HEAD'))
      wrong.push('no hash check of sync')
    if (asks.some(entry => entry.method === 'GET'))
      wrong.push('fetched the file instead of reading OPFS')
  }
  if (!turn.reply.toLowerCase().includes(expected.reply.toLowerCase()))
    wrong.push(`reply lacks "${expected.reply}"`)
  return wrong
}

const ask = async expected => {
  await exec_file(
    'agent-browser',
    [
      '--session',
      SESSION,
      '--profile',
      PROFILE,
      'open',
      `${ORIGIN}${expected.page}`
    ],
    { maxBuffer: BUFFER }
  )
  await browser('wait', 'section[aria-label="Current page"] h1')
  await evaluate(OPEN_CHAT)
  await browser('wait', `${PANEL} textarea`)
  await browser(
    'wait',
    '--fn',
    `!document.querySelector('${PANEL}[aria-busy]')`,
    '--timeout',
    String(TURN_MS)
  )
  await say('/new', 'New session')
  const chat = await evaluate(CHAT_ID)
  const turn = await say(expected.asked)
  return { ...turn, chat }
}

const say = async (asked, answer) => {
  await browser('fill', `${PANEL} textarea`, asked)
  await browser('eval', `document.querySelector('${PANEL}').requestSubmit()`)
  if (!answer)
    await browser(
      'wait',
      '--fn',
      `Boolean(document.querySelector('${PANEL}[aria-busy]'))`,
      '--timeout',
      String(START_MS)
    )
  await browser(
    'wait',
    '--fn',
    answer
      ? `document.querySelector('#chat-panel')?.textContent.includes(${JSON.stringify(answer)}) && !document.querySelector('${PANEL}[aria-busy]')`
      : `!document.querySelector('${PANEL}[aria-busy]')`,
    '--timeout',
    String(TURN_MS)
  )
  return answer ? null : evaluate(LAST_TURN)
}

const SAVE_MS = 60_000

/** Deletes a test chat's session from sync once the tab has saved it. */
const PRUNE = chat => `(async () => {
  const app_url = name => performance.getEntriesByType('resource').map(entry => entry.name).filter(url => url.includes('/' + name)).at(-1) ?? '/' + name
  const { synced } = await import(app_url('src/app/utils/storage-mode.js'))
  const { current_user } = await import(app_url('src/app/utils/serverless.js'))
  const file = 'people/' + current_user.value.phoneNumber + '/vault/Sessions/${chat}.html'
  const until = Date.now() + ${SAVE_MS}
  const saved = () => synced.metadata(file).then(() => true, () => false)
  while (Date.now() < until && !(await saved()))
    await new Promise(resolve => { setTimeout(resolve, 2000) })
  await synced.remove(file)
  return file
})()`

export const main = async ({ log = console } = {}) => {
  const cases = read_items(
    await read_file(path.join(here, 'chat-rooms-cases.html'), 'utf8'),
    'chat-room-case'
  )
  const rows = []
  let failed = 0
  for (const expected of cases) {
    const turn = await ask(expected)
    const wrong = judge(expected, turn)
    if (turn.chat) await evaluate(PRUNE(turn.chat))
    if (wrong.length) failed++
    log.info(
      `${wrong.length ? 'FAIL' : 'pass'}  ${expected.room}  ${expected.name}${wrong.length ? `: ${wrong.join('; ')}` : ''}`
    )
    rows.push(
      item_html('chat-room-run', {
        name: expected.name,
        room: expected.room,
        at: new Date().toISOString(),
        result: wrong.length ? 'fail' : 'pass',
        wrong: wrong.join('; '),
        calls: turn.calls
          .map(call => `${call.name} ${JSON.stringify(call.args)}`)
          .join('\n'),
        reply: turn.reply
      })
    )
  }
  const out = path.join(artifacts_dir, 'chat-rooms')
  await mkdir(out, { recursive: true })
  await write_file(
    path.join(out, 'runs.html'),
    `<h1>Chat room runs</h1>\n${rows.join('')}`
  )
  if (failed) process.exitCode = 1
}

run_entry(import.meta.url, main)
