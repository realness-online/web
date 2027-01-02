import { describe, it, expect } from 'vitest'
import {
  plan_person,
  people,
  statements_in,
  poster_file
} from '@/utils/poster-migration'
import { poster_base_from_html } from '@/utils/poster-base'
import {
  thought_folder_path,
  poster_file_name
} from '@/utils/folder-sync-paths'

const A = '+15555550100'
const OLD = 1600000000000
const NEW = 1800000000000

/** @param {Record<string, string>} files */
const store = files => ({
  get: async key => (key in files ? { body: files[key] } : null),
  walk_meta: async prefix =>
    Object.fromEntries(
      Object.keys(files)
        .filter(key => key.startsWith(prefix))
        .map(key => [key.slice(prefix.length), {}])
    ),
  list: async () => ({ files: [], folders: [A, '.DS_Store', 'server'] })
})

const split = created =>
  `<svg itemid="/${A}/posters/${created}"><use itemprop="shadow" href="#/${A}/shadows/${created}"/><use href="#/${A}/sand/${created}"/></svg>`

const statement = (created, text) =>
  `<div itemscope="" itemid="/${A}/statements/${created}" itemprop="statements"><p itemprop="statement">${text}</p></div>`

describe('@/utils/poster-migration', () => {
  it('reads statement rows with their text', () => {
    expect(statements_in(statement(1, 'fish &amp; chips'))).toEqual([
      { id: `/${A}/statements/1`, statement: 'fish & chips' }
    ])
  })

  it('lists only people folders', async () => {
    expect(await people(store({}))).toEqual([A])
  })

  it('plans each poster path, layer gaps, orphans, and present files', async () => {
    const root = `people/${A}`
    const thought = {
      started_at: NEW,
      statements: [{ statement: 'hello' }]
    }
    const done_path = `${thought_folder_path({ started_at: OLD, statements: [] })}/${poster_file_name(`/${A}/posters/${OLD}`)}`
    const plan = await plan_person(
      store({
        [`${root}/posters/${OLD}.html.gz`]: '<svg></svg>',
        [`${root}/posters/${NEW}.html.gz`]: split(NEW),
        [`${root}/posters/${NEW}-sand.html.gz`]: '<symbol></symbol>',
        [`${root}/posters/${NEW + 9}-rocks.html.gz`]:
          '<symbol><path/></symbol>',
        [`${root}/posters/.DS_Store`]: '',
        [`${root}/statements/index.html.gz`]: statement(NEW + 1000, 'hello'),
        [`${root}/vault/Thoughts/${done_path}.gz`]: '<svg/>'
      }),
      A
    )
    const by_id = Object.fromEntries(plan.posters.map(p => [p.itemid, p]))
    expect(by_id[`/${A}/posters/${OLD}`].status).toBe('present')
    expect(by_id[`/${A}/posters/${NEW}`]).toMatchObject({
      status: 'new',
      path: `Thoughts/${thought_folder_path(thought)}/${poster_file_name(`/${A}/posters/${NEW}`)}`,
      missing: ['shadows'],
      empty: ['sand']
    })
    expect(plan.orphans).toEqual([`${NEW + 9}-rocks.html.gz`])
    expect(plan.unknown).toEqual([])
  })

  it('writes each poster as the base the app saves, its layers found wherever they sit', async () => {
    const root = `people/${A}`
    const sand = `<symbol viewbox="0 0 10 10" itemid="/${A}/sand/${NEW}" itemscope="" itemtype="https://realness.online/cutouts"><path fill="#3e414c" d="M1 1h4v4z"></path></symbol>`
    const files = {
      [`${root}/posters/${NEW}.html.gz`]: split(NEW),
      [`${root}/posters/1700000000000/${NEW}-sand.html.gz`]: sand,
      [`${root}/posters/${OLD}.html.gz`]: `<svg itemid="/${A}/posters/${OLD}" viewBox="0 0 4 4"><path itemprop="bold" d="M0 0h1v1z"></path></svg>`
    }
    const storage = store(files)
    const { posters } = await plan_person(storage, A)
    const by_id = Object.fromEntries(posters.map(p => [p.itemid, p]))

    const fresh = await poster_file(storage, by_id[`/${A}/posters/${NEW}`])
    expect(fresh).toBe(
      `${poster_base_from_html(`/${A}/posters/${NEW}`, {
        poster: split(NEW),
        shadows: null,
        layers: { sand }
      })}\n`
    )
    expect(fresh).toContain('itemprop="sand"')

    const old = await poster_file(storage, by_id[`/${A}/posters/${OLD}`])
    expect(old).toBe(
      `${poster_base_from_html(`/${A}/posters/${OLD}`, { poster: files[`${root}/posters/${OLD}.html.gz`] })}\n`
    )
  })

  it('gives two batch posters in one second their own paths', async () => {
    const root = `people/${A}`
    const plan = await plan_person(
      store({
        [`${root}/posters/${OLD}.html.gz`]: '<svg></svg>',
        [`${root}/posters/${OLD + 5}.html.gz`]: '<svg></svg>'
      }),
      A
    )
    expect(plan.posters.map(p => p.status)).toEqual(['new', 'new'])
  })
})
