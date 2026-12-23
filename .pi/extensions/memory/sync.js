/**
 * k5: remember on the Mac asks the sync server, which answers from the
 * person's synced sessions, vault notes, and graph.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TIMEOUT_MS = 30_000

const model_pass = async () => (await run('realness-model-pass', [], { timeout: 10_000 })).stdout.trim()

/**
 * @param {Record<string, unknown>} params
 * @param {{ origin?: string, pass?: () => Promise<string>, fetch_fn?: typeof fetch }} [options]
 * @returns {Promise<{ text: string, details: Record<string, unknown> }>}
 */
export const ask_sync = async (
  params,
  { origin = process.env.REALNESS_URL || 'https://realness.online', pass = model_pass, fetch_fn = fetch } = {}
) => {
  const response = await fetch_fn(`${origin}/v1/remember`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await pass()}` },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`sync remember failed: ${response.status}`)
  const answer = await response.json()
  return { text: String(answer.text ?? ''), details: answer.details ?? {} }
}
