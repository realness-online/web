import { mkdir, writeFile as write_file } from 'node:fs/promises'
import path from 'node:path'
import { item_html } from '../lib/items.js'
import { contextual_message } from '../src/app/utils/chat-context.js'
import { readFileSync as read_file_sync } from 'node:fs'
import { unwrap } from '../src/app/utils/unwrap.js'
import { pi } from './chat-parts-eval.js'
import { artifacts_dir } from './lib/artifacts.js'
import { is_entry } from './lib/entry.js'

const EXPLORER_CHAT = unwrap(
  read_file_sync(new URL('../src/app/content/chat.md', import.meta.url), 'utf8')
)

const PRODUCER = 'openrouter/deepseek/deepseek-v4.1-flash-1017'
const BARE = [
  '--no-tools',
  '--no-skills',
  '--no-extensions',
  '--no-context-files'
]

/** The three pages chat must name: Thoughts, a note, and a project. */
export const pages = [
  {
    kind: 'thoughts',
    title: 'Thoughts',
    context: {
      origin: 'https://realness.online',
      path: '/',
      title: 'Thoughts',
      person: '/+16282281824',
      types: { '/thoughts': 1 }
    }
  },
  {
    kind: 'note',
    title: 'Pi footer in chat',
    context: {
      origin: 'https://realness.online',
      path: '/vault/+16282281824/notes/1795997000001',
      title: 'Pi footer in chat',
      person: '/+16282281824',
      note: {
        itemid: '/+16282281824/notes/1795997000001',
        file: 'people/+16282281824/vault/Notes/Pi footer in chat.md'
      },
      text: 'The footer shows the model and the branch.'
    }
  },
  {
    kind: 'project',
    title: 'Thought Feeds',
    context: {
      origin: 'https://realness.online',
      path: '/vault/+16282281824/projects/1797981775080',
      title: 'Thought Feeds',
      person: '/+16282281824',
      note: {
        itemid: '/+16282281824/projects/1797981775080',
        file: 'people/+16282281824/vault/Projects/thought-feeds.md',
        skill: 'projects'
      },
      text: 'Thought Feeds Summary What changes. Your thoughts come back as feeds sorted by topic, links, and time.'
    }
  }
]

const QUESTION = 'What page am I on? One line: the title.'

/** Chat's own rules, as the browser sends them, with tools off. */
export const system = `${EXPLORER_CHAT}\n\nTools are off for this turn. Answer from the open page block.`

/** True when the reply names the page's title and no other page's title. */
export const grade = (reply, page) => {
  const text = String(reply ?? '').toLowerCase()
  if (!text.includes(page.title.toLowerCase())) return false
  return pages
    .filter(other => other.kind !== page.kind)
    .every(other => !text.includes(other.title.toLowerCase()))
}

const ask_producer = message =>
  pi(PRODUCER, message, [...BARE, '--system-prompt', system])

/**
 * Ask chat what page it is on for each page kind and grade the reply.
 * @param {{ ask?: typeof ask_producer, out_dir?: string, log?: { info: Function } }} [options]
 */
export const main = async ({
  ask = ask_producer,
  out_dir = path.join(artifacts_dir, 'chat-page-eval'),
  log = console
} = {}) => {
  const results = []
  for (const page of pages) {
    const reply = await ask(contextual_message(QUESTION, page.context))
    const passed = grade(reply, page)
    results.push({ ...page, reply, passed })
    log.info(`${passed ? 'ok' : 'FAIL'} ${page.kind} ${page.title}`)
  }
  const passed = results.every(result => result.passed)
  await mkdir(out_dir, { recursive: true })
  const out = path.join(
    out_dir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}.html`
  )
  await write_file(
    out,
    results
      .map(({ kind, title, reply, passed: ok }) =>
        item_html('chat-page-reply', {
          kind,
          title,
          reply,
          passed: ok ? 'yes' : 'no'
        })
      )
      .join('')
  )
  log.info(out)
  return { results, out, passed }
}

if (is_entry(import.meta.url) && !(await main()).passed) process.exitCode = 1
