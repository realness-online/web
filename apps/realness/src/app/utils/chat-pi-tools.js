/**
 * s1: pi's own extension tools in chat. The build lists them with pi's loader
 * (scripts/lib/explorer-brief.js); each call runs pi's code on the person's
 * VM through `.pi/bin/harness/run-tool.js`, except remember and approve_gate,
 * which the sync server answers from the person's cloud vault.
 */
import brief from 'virtual:explorer-brief'

const RUN_TOOL = '.pi/bin/harness/run-tool.js'

/** Tools chat always sees: a search it must reach for is a search it skips. */
const ALWAYS = new Set(['remember'])
const SHARED_LIMIT = 10
const SHARED_MAX = 25

const auth_headers = async token => {
  const value = token ? await token() : null
  return {
    'content-type': 'application/json',
    ...(value ? { authorization: `Bearer ${value}` } : {})
  }
}

const shared_sessions = async (token, params) => {
  const query = new URLSearchParams({
    q: params.query ?? '',
    limit: String(Math.min(Number(params.limit ?? SHARED_LIMIT), SHARED_MAX))
  })
  const response = await fetch(`/v1/sessions?${query}`, {
    headers: await auth_headers(token)
  })
  if (!response.ok) return ''
  const html = await response.text()
  const paths = [
    ...html.matchAll(/<span itemprop="path">([^<]+)<\/span>/g)
  ].map(match => match[1])
  return paths.length
    ? `\n\nShared sessions (other people's; read one with realness files cat):\n${paths.map(path => `- ${path}`).join('\n')}`
    : ''
}

const sync_remember = async (token, params) => {
  const response = await fetch('/v1/remember', {
    method: 'POST',
    headers: await auth_headers(token),
    body: JSON.stringify(params)
  })
  if (!response.ok) throw new Error(`remember failed: ${response.status}`)
  const answer = await response.json()
  const shared = params.others ? await shared_sessions(token, params) : ''
  return { output: [{ type: 'text', text: `${answer.text ?? ''}${shared}` }] }
}

const sync_gate = async (token, params) => {
  const route = params.undo ? '/v1/gates/undo' : '/v1/gates/answer'
  const response = await fetch(route, {
    method: 'POST',
    headers: await auth_headers(token),
    body: JSON.stringify({ file: params.file, id: params.id })
  })
  if (!response.ok)
    throw new Error(
      `approve_gate failed: ${(await response.text()) || response.status}`
    )
  const text = params.undo
    ? `Gate ${params.id} in ${params.file} is pending again.`
    : `Gate ${params.id} in ${params.file} is approved.`
  return { output: [{ type: 'text', text }] }
}

const SYNC = { remember: sync_remember, approve_gate: sync_gate }

/**
 * @param {{ exec: Function }} shell the VM the chat's commands run on
 * @param {Array<{ extension: string, name: string, description: string, parameters: object }>} [declared]
 * @param {(() => Promise<string | null>) | null} [token] sign-in token for sync
 */
export const pi_tools = (shell, declared = brief.tools, token = null) =>
  declared.map(({ extension, name, description, parameters }) => ({
    name,
    description,
    parameters,
    deferred: !ALWAYS.has(name),
    async execute(params) {
      if (SYNC[name] && token) return SYNC[name](token, params)
      let text = ''
      const result = await shell.exec(
        ['node', RUN_TOOL, extension, name, JSON.stringify(params)],
        {
          onOutput: chunk => {
            text += chunk
          }
        },
        {}
      )
      if (!result.ok || result.value.exitCode !== 0)
        throw new Error(`${name} failed on the VM: ${text.trim()}`)
      return { output: [{ type: 'text', text }] }
    }
  }))
