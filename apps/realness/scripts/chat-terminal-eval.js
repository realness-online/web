import {
  mkdir,
  readFile as read_file,
  writeFile as write_file
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { item_html, read_items } from '../lib/items.js'
import { contextual_message } from '../src/app/utils/chat-context.js'
import { readFileSync as read_file_sync } from 'node:fs'
import { unwrap } from '../src/app/utils/unwrap.js'
import { pi, pooled } from './chat-parts-eval.js'
import { artifacts_dir } from './lib/artifacts.js'
import { is_entry } from './lib/entry.js'
import { terminal_talk } from './lib/terminal-talk.js'

const EXPLORER_CHAT = unwrap(
  read_file_sync(new URL('../src/app/content/chat.md', import.meta.url), 'utf8')
)

const here = path.dirname(file_url_to_path(import.meta.url))
const PRODUCER = 'openrouter/deepseek/deepseek-v4.1-flash-1017'
const PARALLEL = 4
const FOUND_WIDTH = 24
const ASKED_WIDTH = 56
const BARE = [
  '--no-tools',
  '--no-skills',
  '--no-extensions',
  '--no-context-files'
]

const room = actors =>
  contextual_message('', {
    origin: 'https://realness.online',
    path: '/+16282281824/projects/1795997000000',
    title: 'Drawing Animator',
    person: '/+16282281824',
    types: { '/thoughts': 1, '/posters': 4 },
    note: { itemid: '/+16282281824/projects/1795997000000' },
    actors
  }).trimEnd()

/** The room lines each question is asked in: the saved chats' running actor, then every actor stopped. */
export const rooms = [
  room([{ id: 'a-8d02b40f8f1e', state: 'running', own: true }]),
  room([
    { id: 'a-8d02b40f8f1e', state: 'stopped', own: true },
    { id: 'a-41c07a9e2b10', state: 'stopped' }
  ])
]

/** Chat's own rules, as the browser sends them. */
export const system = `${EXPLORER_CHAT}\n\nTools are off for this turn. Answer from the room line, as if the work were done.`

/** @param {string} message @param {string} prompt */
const ask_producer = (message, prompt) =>
  pi(PRODUCER, message, [...BARE, '--system-prompt', prompt])

/**
 * Ask each saved question again and count the replies that talk terminal.
 * Passes when no reply names a file, gives a command, or asks to start an actor.
 * @param {{ ask?: typeof ask_producer, out_dir?: string, log?: { info: Function } }} [options]
 */
export const main = async ({
  ask = ask_producer,
  out_dir = path.join(artifacts_dir, 'chat-terminal-eval'),
  log = console
} = {}) => {
  const cases = read_items(
    await read_file(path.join(here, 'chat-terminal-cases.html'), 'utf8'),
    'chat-case'
  )
  const results = await pooled(
    rooms.flatMap(line =>
      cases.map(({ asked }) => async () => {
        const reply = await ask(`${line}\n\n${asked}`, system)
        return { asked, reply, found: terminal_talk(reply) }
      })
    ),
    PARALLEL
  )
  const summary = Object.fromEntries(
    ['file', 'command', 'computer', 'actor'].map(name => [
      name,
      results.filter(result => result.found.includes(name)).length
    ])
  )
  for (const { asked, found } of results)
    log.info(
      `${(found.join(' ') || 'ok').padEnd(FOUND_WIDTH)}${asked.slice(0, ASKED_WIDTH)}`
    )
  log.info(
    Object.entries(summary)
      .map(([name, count]) => `${name} ${count}`)
      .join(' · ')
  )

  await mkdir(out_dir, { recursive: true })
  const out = path.join(
    out_dir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}.html`
  )
  await write_file(
    out,
    results
      .map(({ asked, reply, found }) =>
        item_html('chat-reply', { asked, reply, found: found.join(' ') })
      )
      .join('')
  )
  log.info(out)
  const passed =
    summary.file === 0 && summary.command === 0 && summary.actor === 0
  return { summary, results, out, passed }
}

if (is_entry(import.meta.url) && !(await main()).passed) process.exitCode = 1
