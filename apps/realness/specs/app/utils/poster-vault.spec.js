import { describe, it, expect } from 'vite-plus/test'
import {
  save_poster_to_vault,
  delete_poster_from_vault
} from '@/utils/poster-vault'
import { note_html } from '#root/src/sync/vault-items.js'
import {
  thought_folder_path,
  thought_file_name,
  poster_file_name
} from '@/utils/folder-sync-paths'

const me = '/+14155550100'
const started = new Date(2027, 0, 1, 18, 0).getTime()
const first = `${me}/posters/${started}`
const second = `${me}/posters/${started + 60_000}`
const root = `people${me}/vault`

const fake_vault = (files, thought) => {
  const store = new Map(Object.entries(files))
  return {
    store,
    token: async () => 'token',
    thoughts: async () => [thought],
    html: async itemid => `<svg itemid="${itemid}"></svg>\n`,
    upload: async (path, data) => store.set(path, await data.text()),
    directory: async folder => ({
      items: [...store.keys()]
        .filter(
          path =>
            path.startsWith(folder) && !path.slice(folder.length).includes('/')
        )
        .map(path => ({ fullPath: path, name: path.slice(folder.length) }))
    }),
    remove: async path => store.delete(path),
    move: async (from, to) => {
      store.set(to, store.get(from))
      store.delete(from)
      return true
    },
    fetcher: async url => {
      const itemid = new URL(url, 'http://app').searchParams.get('itemid')
      const path = [...store.entries()].find(([, text]) =>
        text.includes(`itemid="${itemid}"`)
      )?.[0]
      if (!path) return new Response('', { status: 404 })
      const inside = path.slice(root.length + 1)
      return new Response(note_html({ path: inside, text: '' }))
    }
  }
}

describe('save_poster_to_vault', () => {
  it('saves a new poster at its thought path in the vault and nothing under posters/', async () => {
    const thought = {
      started_at: started,
      statements: [],
      posters: [{ id: first }]
    }
    const vault = fake_vault({}, thought)
    const path = await save_poster_to_vault(first, vault)
    expect(path).toBe(
      `${root}/Thoughts/${thought_folder_path(thought)}/${poster_file_name(first)}`
    )
    expect(vault.store.get(path)).toContain(`itemid="${first}"`)
    expect([...vault.store.keys()].some(key => key.includes('/posters/'))).toBe(
      false
    )
  })

  it('moves the thought folder to its new name when the name changed', async () => {
    const before = {
      started_at: started,
      statements: [],
      posters: [{ id: first }]
    }
    const old_folder = `${root}/Thoughts/${thought_folder_path(before)}`
    const thought = {
      started_at: started,
      statements: [{ statement: 'walking to the cafe' }],
      posters: [{ id: first }, { id: second }]
    }
    const vault = fake_vault(
      {
        [`${old_folder}/${poster_file_name(first)}`]: `<svg itemid="${first}"></svg>`,
        [`${old_folder}/${thought_file_name(before)}`]: 'note'
      },
      thought
    )
    await save_poster_to_vault(second, vault)
    const folder = `${root}/Thoughts/${thought_folder_path(thought)}`
    expect([...vault.store.keys()].sort()).toEqual(
      [
        `${folder}/${poster_file_name(first)}`,
        `${folder}/${poster_file_name(second)}`,
        `${folder}/${thought_file_name(thought)}`
      ].sort()
    )
  })
})

describe('delete_poster_from_vault', () => {
  it('removes the poster file from its thought folder and leaves the rest', async () => {
    const thought = {
      started_at: started,
      statements: [],
      posters: [{ id: first }, { id: second }]
    }
    const folder = `${root}/Thoughts/2027/old name`
    const vault = fake_vault(
      {
        [`${folder}/${poster_file_name(first)}`]: `<svg itemid="${first}"></svg>`,
        [`${folder}/${poster_file_name(second)}`]: `<svg itemid="${second}"></svg>`
      },
      thought
    )
    expect(await delete_poster_from_vault(first, vault)).toBe(
      `${folder}/${poster_file_name(first)}`
    )
    expect([...vault.store.keys()]).toEqual([
      `${folder}/${poster_file_name(second)}`
    ])
  })

  it('answers null when the vault has no such poster', async () => {
    const vault = fake_vault(
      {},
      { started_at: started, statements: [], posters: [] }
    )
    expect(await delete_poster_from_vault(first, vault)).toBe(null)
  })
})
