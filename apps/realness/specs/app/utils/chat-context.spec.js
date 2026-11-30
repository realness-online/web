import { afterEach as after_each, describe, expect, it } from 'vite-plus/test'
import { page_context } from '@/utils/chat-context'

after_each(() => {
  document.body.innerHTML = ''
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
      path: '/docs#posters',
      title: 'Docs',
      text: 'Docs Poster controls',
      items: [],
      thoughts: []
    })
  })

  it('leaves out the header, its buttons and icons', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><header><a>Sco</a><button>3<svg><text>?</text></svg>0 0-p</button><h1>Thoughts</h1></header><h4>Wednesday, October 21</h4></section>'
    expect(page_context({ path: '/' })).toEqual({
      path: '/',
      title: 'Thoughts',
      text: 'Wednesday, October 21',
      items: [],
      thoughts: []
    })
  })

  it('separates facts held in inline elements', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><article aria-label="Plans"><ul><li><span>Organizations</span><p><span>Realness</span><span>20 open</span><span>1 done</span></p></li></ul></article></section>'
    expect(page_context({ path: '/vault' })).toEqual({
      path: '/vault',
      title: 'Plans',
      text: 'Organizations Realness 20 open 1 done',
      items: [],
      thoughts: []
    })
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

  it('lists each microdata item on the page once, pictures included', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><figure><svg itemscope itemtype="/posters" itemid="/+1/posters/1"></svg></figure><svg itemscope itemtype="/posters" itemid="/+1/posters/1"></svg><p itemscope itemtype="/statements" itemid="/+1/statements/2">Hi</p></section>'
    expect(page_context({ path: '/' }).items).toEqual([
      { itemid: '/+1/posters/1', itemtype: '/posters' },
      { itemid: '/+1/statements/2', itemtype: '/statements' }
    ])
  })

  it('reads each thought and the posters and statements it holds', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><section itemscope itemtype="/thoughts" itemid="/+1/thoughts/0"><svg itemscope itemtype="/posters" itemid="/+1/posters/60000"></svg><div itemscope itemid="/+1/thoughts/0"><p itemprop="statement">Cafe</p></div><svg itemscope itemtype="/posters" itemid="/+1/posters/120000"></svg></section><section itemscope itemtype="/thoughts" itemid="/+1/thoughts/9000000"><svg itemscope itemtype="/posters" itemid="/+1/posters/9000000"></svg></section></section>'
    expect(page_context({ path: '/' }).thoughts).toEqual([
      {
        itemid: '/+1/thoughts/0',
        posters: ['/+1/posters/60000', '/+1/posters/120000'],
        statements: [{ itemid: '/+1/thoughts/0', statement: 'Cafe' }]
      },
      {
        itemid: '/+1/thoughts/9000000',
        posters: ['/+1/posters/9000000'],
        statements: []
      }
    ])
  })

  it('names the page past a delete dialog', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><dialog><article><header><h1>Delete Poster</h1></header></article></dialog><h1>Thoughts</h1></section>'
    expect(page_context({ path: '/' }).title).toBe('Thoughts')
  })
})
