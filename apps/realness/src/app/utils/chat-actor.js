import { gate_api, start_actor } from '@/utils/gate'
import { send_chat, watch_chat } from '@/utils/chat'

const PLAN = /^[a-z0-9][a-z0-9-]{0,99}$/
const FRONT = /^---\n([\s\S]*?)\n---\n/
const ACTOR_LINE = /^actor:\s*"?(a-[0-9a-f]+)"?\s*$/m

/**
 * The actor a plan's front matter names, or null.
 * @param {string} text
 */
export const plan_actor = text =>
  ACTOR_LINE.exec(FRONT.exec(text)?.[1] ?? '')?.[1] ?? null

const plan_paths = plan => [
  `vault/Projects/${plan}.md`,
  `vault/Projects/${plan}/index.md`
]

const shell_text = async (shell, script, ...args) => {
  let out = ''
  const result = await shell.exec(
    ['/bin/bash', '-c', script, 'chat-actor', ...args],
    {
      onOutput: (text, _context, { stream }) => {
        if (stream === 'stdout') out += text
      }
    },
    {}
  )
  if (!result.ok || result.value.exitCode !== 0)
    throw new Error(`Plan file command failed: ${script}`)
  return out
}

/**
 * The plan file's path and text, read on the chat's actor.
 * @param {{ exec: Function }} shell
 * @param {string} plan
 */
const FIND_PLAN = `plan="$1"; shift
for path in "$@"; do
  [ -f "$path" ] || realness fetch "$path" > /dev/null 2>&1
  if [ -f "$path" ]; then echo "$path"; exit 0; fi
done
for found in $(realness walk can://orgs/ 2>/dev/null); do
  path="orgs/$found"
  case "$path" in
    orgs/+*/Projects/"$plan".md|orgs/+*/Projects/"$plan"/index.md|orgs/+*/Archive/Projects/"$plan".md|orgs/+*/Archive/Projects/"$plan"/index.md)
      realness fetch "$path" > /dev/null 2>&1
      if [ -f "$path" ]; then echo "$path"; exit 0; fi
      ;;
  esac
done`

const read_plan = async (shell, plan) => {
  const path = (
    await shell_text(shell, FIND_PLAN, plan, ...plan_paths(plan))
  ).trim()
  if (!path) throw new Error(`No plan named ${plan}`)
  return { path, text: await shell_text(shell, 'cat "$1"', path) }
}

/** Front matter gains `actor: <id>`, replacing any actor line it had. */
const NAME_ACTOR = `awk -v id="$2" '
  NR == 1 && $0 == "---" { print; open = 1; next }
  open && /^actor:/ { next }
  open && $0 == "---" { print "actor: " id; open = 0 }
  { print }
' "$1" > "$1.actor" && mv "$1.actor" "$1"`

const name_actor = (shell, path, id) => shell_text(shell, NAME_ACTOR, path, id)

/**
 * The plan's actor, started; a plan with none gets a new one, named in its
 * front matter.
 * @param {any} user
 * @param {{ exec: Function }} shell
 * @param {string} plan
 */
const start_plan_actor = async (user, shell, plan) => {
  if (!PLAN.test(plan)) throw new Error('plan must be a plan name')
  const { path, text } = await read_plan(shell, plan)
  let id = plan_actor(text) ?? undefined
  if (!id) {
    ;({ id } = await gate_api(user, '/v1/actors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    }))
    await name_actor(shell, path, id)
    if (plan_actor((await read_plan(shell, plan)).text) !== id)
      throw new Error(`${path} has no front matter to name its actor`)
  }
  await start_actor(user, { actor: id })
  return id
}

/**
 * The plan's actor, put to sleep on disk; its name stays in the plan, so the
 * next start wakes the same actor.
 * @param {any} user
 * @param {{ exec: Function }} shell
 * @param {string} plan
 */
const stop_plan_actor = async (user, shell, plan) => {
  if (!PLAN.test(plan)) throw new Error('plan must be a plan name')
  const id = plan_actor((await read_plan(shell, plan)).text)
  if (!id) return null
  await gate_api(user, `/v1/actors/${id}/idle`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tier: 'disk' })
  })
  return id
}

/** How long a status read waits for Pi to say it is working. */
const STATUS_MS = 500
const LAST_WORDS = 300

/**
 * Every plan whose front matter names an actor, read on the chat's actor.
 * @param {{ exec: Function }} shell
 * @returns {Promise<Array<{ plan: string, actor: string }>>}
 */
const running_plans = async shell =>
  (
    await shell_text(
      shell,
      'grep -H -m1 "^actor: a-" vault/Projects/*.md vault/Projects/*/index.md orgs/+*/Projects/*.md orgs/+*/Projects/*/index.md orgs/+*/Archive/Projects/*.md orgs/+*/Archive/Projects/*/index.md 2>/dev/null || true'
    )
  )
    .split('\n')
    .map(line =>
      /^(?:vault\/Projects\/|.*\/Projects\/)([^/:]+?)(?:\.md|\/index\.md):actor: (a-[0-9a-f]+)/.exec(
        line
      )
    )
    .filter(match => match !== null)
    .map(([, plan, actor]) => ({ plan, actor }))

/**
 * What one actor's Pi is doing: working or idle, and its last words.
 * @param {{ getIdToken: () => Promise<string> }} user
 * @param {string} actor
 */
const actor_status = async (user, actor) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STATUS_MS)
  let working = false
  let last = ''
  try {
    for await (const record of await watch_chat(user, actor, {
      signal: controller.signal
    })) {
      if (record.type === 'history')
        last =
          record.messages.findLast(message => message.role === 'assistant')
            ?.text ?? ''
      if (record.type === 'working') working = record.on
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    clearTimeout(timer)
  }
  return { working, last: last.trim().slice(-LAST_WORDS) }
}

const status_line = ({ plan, actor, working, last }) =>
  `${plan} on ${actor}: ${working ? 'working' : 'idle'}${last ? ` - ${last}` : ''}`

/**
 * Chat's tool for plan actors: start one, hand its Pi a message such as a
 * skill call, or report what each one is doing.
 * @param {{ getIdToken: () => Promise<string> }} user
 * @param {{ exec: Function }} shell the chat's own actor, where plan files are read
 */
export const actor_tool = (user, shell) => ({
  name: 'actor',
  description:
    "Run plans on their own actors, computers with full Pi; you manage them, the person never does. start starts a plan's actor, or makes one and names it in the plan's front matter. send hands that Pi a message, such as /planning <plan>, and returns at once; Pi works there. status reports what each plan's actor is doing, or one plan's when plan is given. stop puts a plan's actor to sleep when its work is done; the next start wakes it.",
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['start', 'send', 'status', 'stop'] },
      plan: {
        type: 'string',
        description: 'The plan file name, as in realness-plan-actors'
      },
      message: { type: 'string', description: 'For send: what Pi receives' }
    },
    required: ['action']
  },
  async execute({ action, plan, message }) {
    const say = text => ({ output: [{ type: 'text', text }] })
    if (action === 'status') {
      const plans = (await running_plans(shell)).filter(
        entry => !plan || entry.plan === plan
      )
      if (!plans.length) return say('No plan runs on an actor')
      const lines = await Promise.all(
        plans.map(async entry =>
          status_line({ ...entry, ...(await actor_status(user, entry.actor)) })
        )
      )
      return say(lines.join('\n'))
    }
    if (!plan) throw new Error(`${action} needs a plan`)
    if (action === 'stop') {
      const stopped = await stop_plan_actor(user, shell, plan)
      return say(
        stopped ? `${plan} on ${stopped}: stopped` : `${plan} has no actor`
      )
    }
    const id = await start_plan_actor(user, shell, plan)
    if (action === 'send') {
      if (!message) throw new Error('send needs a message')
      void send_chat(user, id, message).catch(() => {})
      return say(`${plan} on ${id}: sent`)
    }
    return say(`${plan} on ${id}: started`)
  }
})
