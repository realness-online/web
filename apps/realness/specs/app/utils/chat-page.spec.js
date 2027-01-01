import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { answer_page_request, page_tool } from '@/utils/chat-page'
import { upload } from '@/utils/serverless'

vi.mock('@/utils/serverless', () => ({
  upload: vi.fn(() => Promise.resolve())
}))

vi.mock('@/utils/export-poster', () => ({
  build_download_svg: svg => svg.cloneNode(true),
  revalidate_poster_files: () => Promise.resolve(),
  wait_for_poster_export_ready: () => Promise.resolve()
}))

vi.mock('@/components/posters/as-figure.vue', () => ({ default: {} }))

vi.mock('@/utils/poster-render', () => ({
  poster_container: () => document.createElement('div'),
  mount_poster: vi.fn(async itemid => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('itemid', itemid)
    svg.innerHTML = '<symbol id="rocks"></symbol>'
    return { svg, unmount: () => {} }
  })
}))

vi.mock('@/use/sync-folder', () => ({
  gather_thoughts: vi.fn(async me => [
    {
      author_id: me,
      started_at: 1795991898382,
      posters: [{ id: `${me}/posters/1795991898382` }],
      statements: [{ id: `${me}/statements/1795991898383`, statement: 'Cafe' }]
    },
    {
      author_id: me,
      started_at: 1795992164343,
      posters: [{ id: `${me}/posters/1795992164343` }],
      statements: []
    }
  ])
}))

const saved_statements = vi.hoisted(() => [])
vi.mock('@/persistence/Storage', async original => {
  const real = await original()
  return {
    ...real,
    Statements: class {
      async save(section) {
        saved_statements.push(section.outerHTML)
      }
    }
  }
})

const THOUGHT = '/+1/thoughts/1795991898382'
const POSTER = '/+1/posters/1795991898382'

const show_thought = () => {
  document.body.innerHTML = `<section aria-label="Current page"><section itemscope itemtype="https://schema.org/CreativeWork" itemid="${THOUGHT}"><figure><svg itemscope itemtype="https://schema.org/VisualArtwork" itemid="${POSTER}"></svg></figure><div itemscope itemid="/+1/statements/1795991898383"><p itemprop="statement">Cafe</p></div></section></section>`
}

after_each(() => {
  document.body.innerHTML = ''
  vi.mocked(upload).mockClear()
})

describe('chat page', () => {
  it('d10: query finds what matches a selector, with its itemid and text', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'query', selector: '[itemid]' },
        '/+1'
      )
    )
    expect(answer.result.total).toBe(3)
    expect(answer.result.matches[0]).toEqual({
      id: THOUGHT,
      type: 'https://schema.org/CreativeWork',
      text: 'Cafe'
    })
    expect(answer.result.matches[1]).toEqual({
      id: POSTER,
      type: 'https://schema.org/VisualArtwork'
    })
  })

  it('d10: query with no selector lists the page items and caps them', async () => {
    show_thought()
    const tool = page_tool(() => '/+1')
    const answer = JSON.parse(
      (await tool.execute({ action: 'query', limit: 1 })).output[0].text
    )
    expect(answer.total).toBe(2)
    expect(answer.matches).toHaveLength(1)
  })

  it('d10: query leaves a draft out', async () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><form><p itemscope itemtype="/statements" itemid="/+1/statements/9"></p></form></section>'
    const answer = JSON.parse(
      await answer_page_request({ id: '1', action: 'query' }, '/+1')
    )
    expect(answer.result).toEqual({ matches: [], total: 0 })
  })

  it('reads a thought as its posters and statements', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'read', itemid: THOUGHT },
        '/+1'
      )
    )
    expect(answer).toEqual({
      id: '1',
      result: {
        id: THOUGHT,
        type: 'thoughts',
        posters: [POSTER],
        statements: [{ id: '/+1/statements/1795991898383', statement: 'Cafe' }]
      }
    })
  })

  it('reads any other item as its microdata', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '2', action: 'read', itemid: '/+1/statements/1795991898383' },
        '/+1'
      )
    )
    expect(answer.result).toEqual({
      id: '/+1/statements/1795991898383',
      type: 'thoughts',
      statement: 'Cafe'
    })
  })

  it('saves a thought’s posters as SVG in its thought folder', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '3', action: 'save', itemid: THOUGHT },
        '/+1'
      )
    )
    const [path] = answer.result.saved
    expect(path).toMatch(/^people\/\+1\/vault\/Thoughts\/.+ — Cafe\/.+\.svg$/)
    expect(vi.mocked(upload).mock.calls[0][0]).toBe(path)
  })

  it('saves each poster whole, drawn off the page, under its own id', async () => {
    document.body.innerHTML = `<section aria-label="Current page"><section itemscope itemtype="https://schema.org/CreativeWork" itemid="${THOUGHT}"><svg itemscope itemtype="https://schema.org/VisualArtwork" itemid="${POSTER}"></svg><svg itemscope itemtype="https://schema.org/VisualArtwork" itemid="/+1/posters/1795991898999"></svg></section></section>`
    const sent = []
    const answer = JSON.parse(
      await answer_page_request(
        { id: '5', action: 'save', itemid: THOUGHT },
        '/+1',
        line => sent.push(JSON.parse(line))
      )
    )
    const names = answer.result.saved.map(path => path.split('/').at(-1))
    expect(names).toEqual(['1795991898382.svg', '1795991898999.svg'])
    const texts = await Promise.all(
      vi.mocked(upload).mock.calls.map(([, blob]) => blob.text())
    )
    expect(texts.every(text => text.includes('id="rocks"'))).toBe(true)
    expect(sent).toEqual([
      { id: '5', working: true },
      { id: '5', working: true }
    ])
  })

  it('says when the item is not on the page', async () => {
    show_thought()
    const answer = JSON.parse(
      await answer_page_request(
        { id: '4', action: 'read', itemid: '/+1/thoughts/9' },
        '/+1'
      )
    )
    expect(answer).toEqual({
      id: '4',
      error: '/+1/thoughts/9 is not on the page'
    })
  })
})

describe('s2: remove', () => {
  const page =
    '<section itemscope itemid="/+1/statements"><div itemscope itemid="/+1/statements/1" itemprop="statements"><p itemprop="statement">`</p></div><div itemscope itemid="/+1/statements/2" itemprop="statements"><p itemprop="statement">Cafe</p></div></section>'

  it('removes one of my statements and keeps the rest', async () => {
    localStorage.me = '/+1'
    localStorage.setItem('/+1/statements', page)
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'remove', itemid: '/+1/statements/1' },
        '/+1'
      )
    )
    expect(answer.result).toEqual({ removed: '/+1/statements/1' })
    expect(saved_statements.at(-1)).not.toContain('/+1/statements/1"')
    expect(saved_statements.at(-1)).toContain('Cafe')
  })

  it("refuses someone else's statement", async () => {
    const answer = JSON.parse(
      await answer_page_request(
        { id: '1', action: 'remove', itemid: '/+2/statements/1' },
        '/+1'
      )
    )
    expect(answer.error).toContain('your own statements')
  })
})

describe('page_tool', () => {
  it('o6: is named items, so page means only what the person sees', () => {
    expect(page_tool(() => '/+1').name).toBe('items')
  })

  it('saves a poster from the page for Explorer', async () => {
    show_thought()
    const tool = page_tool(() => '/+1')
    const { output } = await tool.execute({ action: 'save', itemid: POSTER })
    expect(JSON.parse(output[0].text).saved[0]).toMatch(
      /^people\/\+1\/vault\/Thoughts\//
    )
    expect(upload).toHaveBeenCalledOnce()
  })

  it('saves a poster that is not on the page, by its itemid', async () => {
    show_thought()
    const tool = page_tool(() => '/+1')
    const { output } = await tool.execute({
      action: 'save',
      itemid: '/+1/posters/1795991923399'
    })
    expect(JSON.parse(output[0].text).saved).toEqual([
      'people/+1/vault/Thoughts/1795991923399.svg'
    ])
    expect(upload).toHaveBeenCalledOnce()
  })

  it('k2: lists my thoughts from the store with nothing on the page', async () => {
    const tool = page_tool(() => '/+1')
    const answer = JSON.parse(
      (await tool.execute({ action: 'thoughts', limit: 1 })).output[0].text
    )
    expect(answer).toEqual({
      thoughts: [
        {
          id: '/+1/thoughts/1795992164343',
          started: new Date(1795992164343).toISOString(),
          posters: ['/+1/posters/1795992164343'],
          statements: []
        }
      ],
      total: 2
    })
  })

  it('x1: lists the source files this page runs, from modules and source maps', async () => {
    const origin = location.origin
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      /** @type {any} */ ([
        { name: `${origin}/src/app/views/Vault.vue?t=1` },
        { name: `${origin}/assets/vault-abc.js` },
        { name: 'https://example.com/src/app/other.js' }
      ])
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          sources: [
            '../../src/app/utils/vault-attachments.js',
            '../../node_modules/vue/index.js'
          ]
        })
      }))
    )
    const tool = page_tool(() => '/+1')
    const list = async selector =>
      JSON.parse(
        (await tool.execute({ action: 'code', selector })).output[0].text
      )
    expect(await list()).toEqual({
      root: 'apps/realness',
      files: ['src/app/utils/vault-attachments.js', 'src/app/views/Vault.vue'],
      total: 2
    })
    expect((await list('attach')).files).toEqual([
      'src/app/utils/vault-attachments.js'
    ])
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('k3: saves a poster into a plan folder', async () => {
    const tool = page_tool(() => '/+1')
    const { output } = await tool.execute({
      action: 'save',
      itemid: '/+1/posters/1795991923399',
      folder: 'Projects/realness-drawing-animator'
    })
    expect(JSON.parse(output[0].text).saved).toEqual([
      'people/+1/vault/Projects/realness-drawing-animator/1795991923399.svg'
    ])
  })

  it('k3: saves to Thoughts when the folder is empty', async () => {
    const tool = page_tool(() => '/+1')
    const { output } = await tool.execute({
      action: 'save',
      itemid: '/+1/posters/1795991923399',
      folder: ''
    })
    expect(JSON.parse(output[0].text).saved).toEqual([
      'people/+1/vault/Thoughts/1795991923399.svg'
    ])
  })

  it('k3: refuses a save with no person or a folder outside the vault', async () => {
    const save = (me, folder) =>
      answer_page_request(
        { id: '1', action: 'save', itemid: '/+1/posters/1', folder },
        me
      ).then(JSON.parse)
    expect(await save('/+')).toEqual({
      id: '1',
      error: 'Sign in before saving'
    })
    expect(await save('/+1', '../orgs')).toEqual({
      id: '1',
      error: '../orgs is not a folder in the vault'
    })
    expect(upload).not.toHaveBeenCalled()
  })
})
