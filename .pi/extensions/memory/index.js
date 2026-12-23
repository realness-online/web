/**
 * Memory Extension
 *
 * `remember` - ranked recall over the person's past sessions, vault notes,
 * and plan graph. k6: the sync server answers every action from the person's
 * synced vault, so the Mac and every actor see the same memory.
 *
 * Two ways in: the `remember` tool for the agent, and `/remember` for a human
 * to read the same results in the chat.
 */
/**
 * @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { Type } from 'typebox'
import { StringEnum } from '@earendil-works/pi-ai'
import { format_shared } from './shared.js'
import { ask_sync } from './sync.js'
import { is_actor } from '../../bin/lib/harness-settings.js'

const IN_ACTOR = is_actor()
const run = promisify(execFile)
const REALNESS_CLI =
  process.env.REALNESS_CLI ??
  fileURLToPath(new URL('../../../apps/realness/tools/cli/bin/realness.js', import.meta.url))
const CLI_OPTIONS = { timeout: 30000, maxBuffer: 4 << 20 }

/** @param {string[]} args */
const realness = async args => {
  const [file, ...rest] = IN_ACTOR ? ['realness', ...args] : ['node', REALNESS_CLI, ...args]
  return JSON.parse((await run(file, rest, CLI_OPTIONS)).stdout)
}

/**
 * An actor asks through `realness vault remember`, signed with its harness
 * pass; the Mac signs with the person's own sign-in.
 * @param {Record<string, unknown>} params
 */
const ask = params => (IN_ACTOR ? realness(['vault', 'remember', JSON.stringify(params), '--json']) : ask_sync(params))

/** q4: sessions other people shared, from the sync server. */
const find_shared = async (query, limit) =>
  (await realness(['vault', 'sessions', query, '--limit', String(limit), '--json'])).sessions

/** @param {ExtensionAPI} pi */
const memoryExtension = pi => {
  pi.registerTool({
    name: 'remember',
    label: 'Remember',
    description:
      'Ranked recall over past pi sessions, vault notes, and plans, answered by the ' +
      'sync server from the synced vault. Returns matching turns with snippets, a date, ' +
      'and the session file to reopen. Use instead of grepping session files when the ' +
      'question is about earlier work - what we decided, tried, or fixed.',
    promptSnippet: 'Search past sessions for earlier decisions and work',
    promptGuidelines: [
      'Use remember when the user asks "what did we do about X", "did we already ' +
        'try X", or when a task smells like a repeat of earlier work. Prefer it ' +
        'over reading session files directly.'
    ],
    parameters: Type.Object({
      action: StringEnum(/** @type {const} */ (['search', 'note', 'related', 'where', 'unwritten', 'stats'])),
      path: Type.Optional(
        Type.String({
          description:
            'For action note: a vault note path from a search hit. For action related or where: a plan itemid, a plan name, or a plan node id. where names the last session that touched the plan, how it ended, and the next step.'
        })
      ),
      query: Type.Optional(
        Type.String({
          description: 'Words to search for. Typos are tolerated; the last word is also matched as a prefix.'
        })
      ),
      project: Type.Optional(
        Type.String({
          description: 'Filter by part of the working directory, e.g. realness, seeq, realness.'
        })
      ),
      since: Type.Optional(
        Type.String({
          description: 'ISO date lower bound, e.g. 2026-09-01.'
        })
      ),
      limit: Type.Optional(
        Type.Number({
          description: 'Maximum hits (default 10).'
        })
      ),
      others: Type.Optional(
        Type.Boolean({
          description:
            'For action search: also search sessions other people shared, on the sync server. Off by default; set it only when the person asks to widen the search to other people.'
        })
      )
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const action = params.action ?? 'search'
      const [answer, shared] = await Promise.all([
        ask({ ...params, action, exclude_session: ctx?.sessionManager?.getSessionId() }),
        params.others && action === 'search' ? find_shared(params.query, params.limit ?? 10) : []
      ])
      return {
        content: [{ type: 'text', text: answer.text + format_shared(shared) }],
        details: { ...answer.details, source: 'sync', shared: shared.length }
      }
    }
  })
  pi.registerCommand('remember', {
    description: 'Search past sessions. Usage: /remember <words>. Results post to the chat.',
    hidden: true,
    handler: async (args, ctx) => {
      const query = (args || '').trim()
      if (!query) {
        ctx.ui.notify('remember: usage /remember <words>', 'info')
        return
      }
      const answer = await ask({
        action: 'search',
        query,
        limit: 10,
        exclude_session: ctx.sessionManager.getSessionId()
      })
      pi.sendMessage({
        customType: 'remember',
        content: answer.text,
        display: true,
        details: { query, count: answer.details.count ?? 0 }
      })
    }
  })
}
export default memoryExtension
