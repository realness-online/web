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
