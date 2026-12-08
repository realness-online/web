/**
 * q3: chat searches and reads the orgs a person is in, on the sync server,
 * copying nothing to the VM. The server's `can` decides what each person sees.
 */
import { read_items } from '#root/lib/items.js'

const LIMIT = 20

/**
 * @param {string | null} token
 * @returns {Record<string, string>}
 */
const headers = token => (token ? { authorization: `Bearer ${token}` } : {})

/**
 * @param {() => Promise<string | null>} token
 * @param {string} path
 */
const get = async (token, path) => {
  const response = await fetch(`/v1/${path}`, {
    headers: headers(await token())
  })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  return response
}

/**
 * The orgs this person is in, one line each: folder, title, then the
 * short name a member may say, as SMS.
 * @param {() => Promise<string | null>} token
 */
const shared_orgs = async token => {
  const { orgs } = await (await get(token, 'orgs')).json()
  return orgs
    .map(({ name, title, short }) =>
      [`orgs/${name}/`, title, short && `(${short})`].filter(Boolean).join(' ')
    )
    .join('\n')
}

/**
 * Pages in one org folder that match, best first.
 * @param {() => Promise<string | null>} token
 * @param {{ folder: string, query: string, limit?: number }} params
 */
const shared_search = async (token, { folder, query, limit = LIMIT }) => {
  const place = folder.replace(/\/?$/, '/')
  const search = new URLSearchParams({
    folder: place,
    q: query,
    limit: String(Math.min(limit, LIMIT))
  })
  const html = await (await get(token, `search?${search}`)).text()
  return read_items(html, 'page')
    .map(({ path }) => path)
    .join('\n')
}

/**
 * @param {() => Promise<string | null>} token
 */
export const shared_tool = token => ({
  name: 'shared',
  description:
    "Search and read the data of the orgs the person is in, on the sync server, without copying it. orgs lists each org's folder and title, as orgs/+share-more-stories/ Share More Stories (SMS); a person may name an org by its title or its short name in brackets. search finds pages in one org folder by words, best first; try several wordings, as refund, money back, chargeback. read returns one page's text by its path.",
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['orgs', 'search', 'read'] },
      folder: {
        type: 'string',
        description: 'For search: an org folder, as orgs/+share-more-stories/'
      },
      query: { type: 'string', description: 'For search: the words to find' },
      limit: { type: 'number', description: 'For search: 20 at most' },
      path: {
        type: 'string',
        description: 'For read: a path from search, as orgs/+name/data/a.html'
      }
    },
    required: ['action']
  },
  /** @param {{ action: string, folder?: string, query?: string, limit?: number, path?: string }} params */
  async execute({ action, folder = '', query = '', limit, path = '' }) {
    let text = ''
    if (action === 'orgs') text = await shared_orgs(token)
    else if (action === 'search')
      text = await shared_search(token, { folder, query, limit })
    else if (action === 'read' && path.startsWith('orgs/+'))
      text = await (await get(token, path)).text()
    else throw new Error(`shared: ${action} needs a folder or an orgs/ path`)
    return { output: [{ type: 'text', text: text || 'Nothing found.' }] }
  }
})
