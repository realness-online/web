#!/usr/bin/env node
/**
 * Rebuilds a plan's work history from the sessions that edited it: when each
 * session changed the plan, what Scott asked for, and which steps it finished.
 * Stores nothing; `/promote` reads the output.
 *
 * A moved plan names each of its paths.
 *
 *     node .pi/bin/plans/plan-history.js orgs/+realness/Projects/planning-performance/index.md vault/Projects/realness-planning-performance/index.md
 */
import { readdirSync as readdir_sync, readFileSync as read_file_sync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { gunzipSync as gunzip_sync } from 'node:zlib'
import { parse_html } from '../lib/harness-dependencies.js'

const root = resolve(file_url_to_path(new URL('../../..', import.meta.url)))
const SESSIONS = join(root, 'vault/Sessions')
const ARTICLE = /<article\b[\s\S]*?<\/article>/g
const NOISE = /^(<skill |Earlier in this chat|This session continues|Warning:)/

/** @param {string} text */
const unescape = text =>
  text
    .replace(/&#10;/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * @typedef {{ session: string, at: string, asked: string[], finished: string[], edits: number }} Visit
 */

/**
 * @typedef {{ session: string, at: string, tool: 'edit' | 'write' | 'read', path: string, content?: string, oldText?: string, newText?: string }} PlanEvent
 */

/**
 * @typedef {{ at: string, session: string, content: string }} PlanVersion
 */

/**
 * One session's visit to the plan, or null when the session never changed it.
 * @param {string} html
 * @param {string[]} plans the plan's paths from the harness root, old and new
 * @returns {Visit | null}
 */
export const visit_of = (html, plans) => {
  /** @type {Visit} */
  const visit = { session: '', at: '', asked: [], finished: [], edits: 0 }
  let asked = ''
  for (const [article] of html.matchAll(ARTICLE)) {
    const role = article.match(/itemprop="role">(\w+)</)?.[1]
    if (role === 'user') {
      const text = unescape(article.match(/itemprop="(?:content|text)">([^<]+)</)?.[1] ?? '')
      if (text && !NOISE.test(text)) asked = text.slice(0, 200)
      continue
    }
    if (role !== 'assistant') continue
    for (const [call] of article.matchAll(/<span itemprop="type">toolCall<\/span>[\s\S]*?<\/div><\/div><\/li>/g)) {
      const name = call.match(/itemprop="name">(\w+)</)?.[1]
      const path = call.match(/itemprop="path">([^<]+)</)?.[1] ?? ''
      if (!['edit', 'write'].includes(name ?? '') || !plans.some(plan => path === plan || path.endsWith(`/${plan}`)))
        continue
      visit.edits++
      visit.at ||= article.match(/itemprop="timestamp">([^<]+)</)?.[1] ?? ''
      visit.session ||= article.match(/itemid="\/(?:[^"/]+\/)?sessions\/([^/"]+)/)?.[1] ?? ''
      if (asked && !visit.asked.includes(asked)) visit.asked.push(asked)
      for (const [, id] of unescape(call).matchAll(/~~(\w+)~~/g))
        if (!visit.finished.includes(id)) visit.finished.push(id)
    }
  }
  return visit.edits ? visit : null
}

/**
 * The plan's successful write, edit and full read calls in one session, in the order the session made them.
 * @param {string} html
 * @param {string[]} plans
 * @returns {PlanEvent[]}
 */
export const events_of = (html, plans) => {
  const { document } = parse_html(html)
  const session = html.match(/itemid="\/(?:[^"/]+\/)?sessions\/([^/"]+)/)?.[1] ?? ''
  const results = new Map()
  for (const article of document.querySelectorAll('article')) {
    if (article.querySelector('[itemprop="role"]')?.textContent !== 'toolResult') continue
    const id = article.querySelector('[itemprop="toolCallId"]')?.textContent
    if (!id) continue
    results.set(id, {
      failed: article.querySelector('[itemprop="isError"]')?.getAttribute('value') === 'true',
      text: article.querySelector('[itemprop="text"]')?.textContent ?? ''
    })
  }
  /** @type {PlanEvent[]} */
  const events = []
  let at = ''
  for (const article of document.querySelectorAll('article')) {
    const stamp = article.querySelector('span[itemprop="timestamp"]')?.textContent
    if (stamp) at = stamp
    if (article.querySelector('[itemprop="role"]')?.textContent !== 'assistant') continue
    for (const span of article.querySelectorAll('span[itemprop="type"]')) {
      if (span.textContent !== 'toolCall') continue
      const wrap = span.parentElement
      const tool = wrap?.querySelector(':scope > span[itemprop="name"]')?.textContent
      if (!['edit', 'write', 'read'].includes(tool ?? '')) continue
      const id = wrap?.querySelector(':scope > span[itemprop="id"]')?.textContent
      const args = wrap?.querySelector(':scope > div[itemprop="arguments"]')
      const path = args?.querySelector(':scope > span[itemprop="path"]')?.textContent ?? ''
      if (!plans.some(plan => path === plan || path.endsWith(`/${plan}`))) continue
      const result = id ? results.get(id) : undefined
      if (result?.failed) continue
      if (tool === 'write') {
        const content = args?.querySelector(':scope > pre[itemprop="content"]')?.textContent
        if (content !== undefined) events.push({ session, at, tool, path, content })
        continue
      }
      if (tool === 'read') {
        const offset = args?.querySelector(':scope > data[itemprop="offset"]')?.getAttribute('value')
        const content = result?.text ?? ''
        if ((offset && offset !== '1') || !content || content.includes('more lines in file')) continue
        events.push({ session, at, tool, path, content })
        continue
      }
      for (const block of args?.querySelectorAll(':scope > ol[itemprop="edits"] > li > div') ?? []) {
        const oldText = block.querySelector('[itemprop="oldText"]')?.textContent ?? ''
        const newText = block.querySelector('[itemprop="newText"]')?.textContent ?? ''
        events.push({ session, at, tool, path, oldText, newText })
      }
    }
  }
  return events
}

/**
 * Replay saved versions from session events: a write or full read starts a version, and an edit that matches the current text starts the next. An edit that does not match is skipped until the next saved copy.
 * @param {PlanEvent[]} events
 * @returns {PlanVersion[]}
 */
export const versions_from = events => {
  let text = ''
  /** @type {PlanVersion[]} */
  const versions = []
  const save = event => {
    if (text === versions.at(-1)?.content) return
    versions.push({ at: event.at, session: event.session, content: text })
  }
  for (const event of events) {
    if (event.tool === 'write' || event.tool === 'read') {
      text = event.content ?? ''
      save(event)
      continue
    }
    if (text.split(event.oldText ?? '').length - 1 !== 1) continue
    text = text.replace(event.oldText ?? '', event.newText ?? '')
    save(event)
  }
  return versions
}

/**
 * One session's saved versions of the plan, in the order the session saved them.
 * @param {string} html
 * @param {string[]} plans
 * @returns {PlanVersion[]}
 */
export const versions_of = (html, plans) => versions_from(events_of(html, plans))

/**
 * Every saved version of the plan across its sessions, oldest first.
 * @param {string[]} plans the plan's paths from the harness root, old and new
 * @param {string} [sessions]
 * @returns {PlanVersion[]}
 */
export const history_versions_of = (plans, sessions = SESSIONS) => {
  /** @type {PlanEvent[]} */
  const events = []
  let order = 0
  for (const name of readdir_sync(sessions)
    .filter(entry => /^\d{4}-.*\.html(\.gz)?$/.test(entry))
    .sort()) {
    const raw = read_file_sync(join(sessions, name))
    const found = events_of((name.endsWith('.gz') ? gunzip_sync(raw) : raw).toString(), plans)
    for (const event of found) events.push({ ...event, order: order++ })
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || /** @type {any} */ (a).order - /** @type {any} */ (b).order)
  return versions_from(events)
}

/**
 * Every session's visit to the plan, oldest first.
 * @param {string[]} plans the plan's paths from the harness root, old and new
 * @param {string} [sessions]
 */
export const history_of = (plans, sessions = SESSIONS) =>
  readdir_sync(sessions)
    .filter(name => /^\d{4}-.*\.html(\.gz)?$/.test(name))
    .sort()
    .flatMap(name => {
      const raw = read_file_sync(join(sessions, name))
      const visit = visit_of((name.endsWith('.gz') ? gunzip_sync(raw) : raw).toString(), plans)
      return visit ? [visit] : []
    })

if (process.argv[1] === file_url_to_path(import.meta.url)) {
  const plans = process.argv.slice(2).map(path => relative(root, resolve(path)))
  for (const visit of history_of(plans)) {
    console.log(`## ${visit.at.slice(0, 10)} - session ${visit.session}, ${visit.edits} edit(s)`)
    if (visit.finished.length) console.log(`Finished: ${visit.finished.join(', ')}`)
    for (const asked of visit.asked) console.log(`- ${asked}`)
    console.log('')
  }
}
