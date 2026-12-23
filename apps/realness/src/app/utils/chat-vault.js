/**
 * m2: chat reads the signed-in person's own vault through sync, from any page
 * and without waking a VM.
 */
import { read_items } from '#root/lib/items.js'

const LIMIT = 10
const MAX_LIMIT = 25

/** @returns {Promise<Record<string, string>>} */
const headers = async token => {
  const value = await token()
  return value ? { authorization: `Bearer ${value}` } : {}
}

/**
 * @param {() => Promise<string | null>} token
 */
export const vault_tool = token => ({
  name: 'vault',
  description:
    "Search and read the signed-in person's vault and the orgs they belong to on the sync server, on the open page or another one, without waking a VM. search finds notes and plans by words, best first, each with its path and a short snippet; org paths start with orgs/+name/. read returns one note's full text by a path from search.",
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['search', 'read'] },
      query: { type: 'string', description: 'For search: the words to find' },
      limit: { type: 'number', description: 'For search: 25 at most' },
      path: {
        type: 'string',
        description: 'For read: a vault path from search, as Projects/foo.md'
      }
    },
    required: ['action']
  },
  /** @param {{ action: string, query?: string, limit?: number, path?: string }} params */
  async execute({ action, query = '', limit = LIMIT, path = '' }) {
    const auth = await headers(token)
    if (action === 'search') {
      const search = new URLSearchParams({
        q: query,
        limit: String(Math.min(Number(limit), MAX_LIMIT))
      })
      const response = await fetch(`/v1/vault/search?${search}`, {
        headers: auth
      })
      if (!response.ok) throw new Error(`vault search: ${response.status}`)
      const hits = read_items(await response.text(), 'hit')
      const text = hits.length
        ? hits
            .map(
              hit =>
                `- ${hit.path}${hit.title ? ` (${hit.title})` : ''}\n   ${(hit.text ?? '').replace(/\s+/g, ' ')}`
            )
            .join('\n')
        : `No vault notes match "${query}".`
      return { output: [{ type: 'text', text }] }
    }
    if (action === 'read') {
      const wanted = new URLSearchParams({ path })
      const response = await fetch(`/v1/vault/note?${wanted}`, {
        headers: auth
      })
      if (!response.ok) throw new Error(`vault read: ${response.status}`)
      const [note] = read_items(await response.text(), 'note')
      return {
        output: [{ type: 'text', text: note?.text ?? 'Note not found.' }]
      }
    }
    throw new Error(`vault: ${action} is not an action`)
  }
})
