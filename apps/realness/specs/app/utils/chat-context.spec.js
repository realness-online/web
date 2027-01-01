import { afterEach as after_each, describe, expect, it } from 'vite-plus/test'
import { note_load, page_context } from '@/utils/chat-context'

after_each(() => {
  document.body.innerHTML = ''
  localStorage.removeItem('me')
})

describe('page context', () => {
  it('includes page text but excludes navigation, drafts, hidden content and query credentials', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><nav>Navigation</nav><h1>Docs</h1><p>Poster controls</p><form>Private form<input value="secret" /></form><p contenteditable>Unsent thought</p><aside hidden>Hidden content</aside></section><aside id="chat-panel">Conversation</aside>'
    expect(
      page_context({
        path: '/docs',
        hash: '#posters',
        query: { token: 'secret' }
      })
    ).toEqual({
      origin: location.origin,
      path: '/docs#posters',
      title: 'Docs',
      person: null,
      text: '# Docs\n\nPoster controls'
    })
  })

  it('leaves out the header, its buttons and icons', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><header><a>Sco</a><button>3<svg><text>?</text></svg>0 0-p</button><h1>Thoughts</h1></header><h4>Wednesday, October 21</h4></section>'
    expect(page_context({ path: '/' })).toEqual({
      origin: location.origin,
      path: '/',
      title: 'Thoughts',
      person: null,
      text: '#### Wednesday, October 21'
    })
  })

  it('separates facts held in inline elements', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><article aria-label="Plans"><ul><li><span>Organizations</span><p><span>Realness</span><span>20 open</span><span>1 done</span></p></li></ul></article></section>'
    expect(page_context({ path: '/vault' })).toEqual({
      origin: location.origin,
      path: '/vault',
      title: 'Plans',
      person: null,
      text: '- Organizations Realness 20 open 1 done'
    })
  })

  it('keeps headings, lists and tables readable', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><h2>Nodes</h2><table><tr><th>Id</th><th>Goal</th></tr><tr><td>a1</td><td>Chat knows the page</td></tr></table><ul><li>One</li><li>Two</li></ul></section>'
    expect(page_context({ path: '/' }).text).toBe(
      '## Nodes\n\n| Id | Goal |\n| a1 | Chat knows the page |\n\n- One\n- Two'
    )
  })

  it('names the page by its article label, not its logo heading', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><article aria-label="Plans"><header><h1>Realness</h1><p>Planning</p></header></article></section>'
    expect(page_context({ path: '/vault' }).title).toBe('Plans')
  })

  it('names a note by its heading, not the generic Note label', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><article aria-label="Note"><section itemprop="articleBody"><h1>Pi footer in chat</h1><p>Body</p></section></article></section>'
    expect(page_context({ path: '/vault' }).title).toBe('Pi footer in chat')
  })

  it('maps what kinds of item are on screen, without their ids or contents', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><section itemscope role="feed"><section itemscope itemtype="https://schema.org/CreativeWork" itemid="/+1/thoughts/0"><svg itemscope itemprop="posters" itemtype="https://schema.org/VisualArtwork" itemid="/+1/posters/0"><meta itemprop="width" content="16"></svg><div itemscope itemprop="statements" itemid="/+1/thoughts/0"><p itemprop="statement">Cafe</p></div></section><svg itemscope itemtype="https://schema.org/VisualArtwork" itemid="/+1/posters/1" aria-label="Poster from Sunday"></svg></section></section>'
    expect(page_context({ path: '/' }, { on_screen: () => true })).toEqual({
      origin: location.origin,
      path: '/',
      title: 'Thoughts',
      person: null,
      types: {
        'https://schema.org/CreativeWork': 1,
        'https://schema.org/VisualArtwork': 1
      }
    })
  })

  it('leaves items off screen out of the map', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><section itemscope itemtype="https://schema.org/CreativeWork" itemid="/+1/thoughts/0"></section><section itemscope itemtype="https://schema.org/CreativeWork" itemid="/+1/thoughts/1"></section></section>'
    const seen = element => element.getAttribute('itemid') === '/+1/thoughts/1'
    expect(page_context({ path: '/' }, { on_screen: seen }).types).toEqual({
      'https://schema.org/CreativeWork': 1
    })
  })

  it('leaves untyped wrappers and items with no itemid out of the map', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><nav itemscope itemtype="https://schema.org/SiteNavigationElement" aria-label="Site"><a itemprop="url" href="/vault">Vault</a></nav><div itemscope><p itemscope itemtype="/statements" itemid="/+1/statements/2"></p></div></section>'
    expect(
      page_context({ path: '/' }, { on_screen: () => true }).types
    ).toEqual({
      '/statements': 1
    })
  })

  it('leaves a draft out of the map', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><form><p itemscope itemtype="/statements" itemid="/+1/statements/9"></p></form></section>'
    expect(
      page_context({ path: '/' }, { on_screen: () => true }).types
    ).toBeUndefined()
  })

  it('names the page past a delete dialog', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><dialog><article><header><h1>Delete Poster</h1></header></article></dialog><h1>Thoughts</h1></section>'
    expect(page_context({ path: '/' }).title).toBe('Thoughts')
  })

  it('r1: names who is signed in, and no one when signed out', () => {
    document.body.innerHTML = '<section aria-label="Current page"></section>'
    expect(page_context({ path: '/' }).person).toBe(null)
    localStorage.me = '/+'
    expect(page_context({ path: '/' }).person).toBe(null)
    localStorage.me = '/+16282281824'
    expect(page_context({ path: '/' }).person).toBe('/+16282281824')
  })

  it('r2: on a plan page, names the plan, its file, and the items it names', () => {
    const posters = [
      '/+1/posters/1795991898382',
      '/+1/posters/1795991923399',
      '/+1/posters/1795991962232',
      '/+1/posters/1795992164343'
    ]
    document.body.innerHTML = `<section aria-label="Current page"><article aria-label="Note"><section itemprop="articleBody"><h1>Drawing Animator</h1><p>From thought <code>/+1/thoughts/1795991898382</code>.</p><table><tbody>${posters.map(id => `<tr><td><code>${id}</code></td></tr>`).join('')}</tbody></table><p>Again ${posters[0]}</p></section></article><footer aria-label="Note file"><code>Projects/realness-drawing-animator/index.md</code></footer></section>`
    const room = page_context({ path: '/vault/+1/projects/1795997000000' })
    expect(room.note).toEqual({
      itemid: '/+1/projects/1795997000000',
      file: 'Projects/realness-drawing-animator/index.md',
      skill: 'projects'
    })
    expect(room.names).toEqual(['/+1/thoughts/1795991898382', ...posters])
    expect(room.named).toBe(5)
  })

  it('c2: a plan note names the actor path to load before the turn', () => {
    expect(
      note_load({
        note: {
          itemid: '/+1/projects/1',
          file: 'Projects/terminal-start.md'
        }
      })
    ).toBe('vault/Projects/terminal-start.md')
    expect(
      note_load({
        note: { itemid: '/+1/projects/2', file: 'Projects/foo/index.md' }
      })
    ).toBe('vault/Projects/foo')
    expect(
      note_load({
        note: {
          itemid: '/+1/projects/3',
          file: 'orgs/+realness/Projects/youtube.md'
        }
      })
    ).toBe('orgs/+realness/Projects/youtube.md')
    expect(
      note_load({
        note: {
          itemid: '/+1/projects/4',
          file: 'people/+16282281824/vault/Projects/terminal-start.md'
        }
      })
    ).toBe('vault/Projects/terminal-start.md')
    expect(
      note_load({
        note: {
          itemid: '/+1/projects/5',
          file: 'people/+16282281824/vault/Projects/foo/index.md'
        }
      })
    ).toBe('vault/Projects/foo')
    expect(note_load({ note: { file: 'Notes/todo.md' } })).toBe(null)
    expect(note_load({})).toBe(null)
  })

  it('r2: a page that is no note and names nothing adds neither', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><h1>Docs</h1></section>'
    const room = page_context({ path: '/docs' })
    expect('note' in room).toBe(false)
    expect('names' in room).toBe(false)
  })
})
