#!/usr/bin/env node
/**
 * A learning is a situation plus an action. This checks the shape of every
 * line under `## Learnings` in AGENTS.md, so a vague line fails the build
 * instead of going quiet.
 *
 * A line passes when it names when to recall it (a trigger word, or a
 * `situation: action` colon), carries no hedge, and stays under 45 words.
 */
import { readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'

const MAX_WORDS = 45
/** Words that name a moment, so the line can be recalled. */
const TRIGGERS =
  /\b(when|before|after|while|until|until|on|at|during|if|for|once|every|each|asked|afterwards|instead|given)\b/i
/** Hedges and moods: an action cannot fail these, so they teach nothing. */
const HEDGES = /\b(be careful|be mindful|always|sometimes|maybe|try to|should probably|generally|usually|it depends)\b/i
/** A subject with no referent; the line reads context free. */
const DANGLING = /^-\s+(this|that|it|they|these|those)\b/i

/** The bullets under the Learnings heading, with their line numbers. */
export const learnings_of = source => {
  const lines = source.split('\n')
  const start = lines.findIndex(line => /^## Learnings\s*$/.test(line))
  if (start === -1) return []
  const found = []
  for (let at = start + 1; at < lines.length; at++) {
    const line = lines[at]
    if (/^## /.test(line)) break
    if (line.startsWith('- ')) found.push({ line: at + 1, text: line.slice(2) })
  }
  return found
}

/**
 * Why one learning fails, or null when its shape holds.
 * @param {string} text
 * @returns {string | null}
 */
export const fault_of = text => {
  const words = text.trim().split(/\s+/)
  if (words.length > MAX_WORDS) return `${words.length} words; keep under ${MAX_WORDS}`
  if (DANGLING.test(`- ${text}`)) return 'opens with this, that, or it: no situation'
  if (HEDGES.test(text)) return 'hedges; name the moment and the action'
  if (!TRIGGERS.test(text) && !text.includes(':')) return 'no situation; add when, or use situation: action'
  return null
}

/** The report for one AGENTS.md body: `{ count, faults }`. */
export const report_of = source => {
  const lines = learnings_of(source)
  const faults = lines
    .map(({ line, text: body }) => ({ line, body, fault: fault_of(body) }))
    .filter(({ fault }) => fault)
  return { count: lines.length, faults }
}

/** Check AGENTS.md: one line on success, the faults on failure. */
export const main = (file = resolve(process.env.LEARNINGS_FILE ?? 'AGENTS.md')) => {
  const { count, faults } = report_of(read_file_sync(file, 'utf8'))
  if (!count) {
    process.stderr.write('learnings: AGENTS.md has no ## Learnings bullets\n')
    return 1
  }
  if (faults.length) {
    process.stderr.write(
      `learnings: ${faults.length} line(s) need a situation and an action:\n${faults
        .map(({ line, fault, body }) => `  AGENTS.md:${line} ${fault}\n    ${body}`)
        .join('\n')}\n`
    )
    return 1
  }
  process.stdout.write(`learnings: ${count} lines, each with a situation\n`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === file_url_to_path(import.meta.url)) process.exit(main())
