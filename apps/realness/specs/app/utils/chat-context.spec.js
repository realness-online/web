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
      origin: location.origin,
      path: '/docs#posters',
      title: 'Docs',
      text: 'Docs Poster controls'
    })
  })

  it('leaves out the header, its buttons and icons', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><header><a>Sco</a><button>3<svg><text>?</text></svg>0 0-p</button><h1>Thoughts</h1></header><h4>Wednesday, October 21</h4></section>'
    expect(page_context({ path: '/' })).toEqual({
      origin: location.origin,
      path: '/',
      title: 'Thoughts',
      text: 'Wednesday, October 21'
    })
  })

  it('separates facts held in inline elements', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><article aria-label="Plans"><ul><li><span>Organizations</span><p><span>Realness</span><span>20 open</span><span>1 done</span></p></li></ul></article></section>'
    expect(page_context({ path: '/vault' })).toEqual({
      origin: location.origin,
      path: '/vault',
      title: 'Plans',
      text: 'Organizations Realness 20 open 1 done'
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

  it('maps what kinds of item are on screen, without their ids or contents', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><section itemscope role="feed"><section itemscope itemtype="/thoughts" itemid="/+1/thoughts/0"><svg itemscope itemprop="posters" itemtype="/posters" itemid="/+1/posters/0"><meta itemprop="width" content="16"></svg><div itemscope itemprop="statements" itemid="/+1/thoughts/0"><p itemprop="statement">Cafe</p></div></section><svg itemscope itemtype="/posters" itemid="/+1/posters/1" aria-label="Poster from Sunday"></svg></section></section>'
    expect(page_context({ path: '/' }, { on_screen: () => true })).toEqual({
      origin: location.origin,
      path: '/',
      title: 'Thoughts',
      types: { '/thoughts': 1, '/posters': 1 }
    })
  })

  it('leaves items off screen out of the map', () => {
    document.body.innerHTML =
      '<section aria-label="Current page"><section itemscope itemtype="/thoughts" itemid="/+1/thoughts/0"></section><section itemscope itemtype="/thoughts" itemid="/+1/thoughts/1"></section></section>'
    const seen = element => element.getAttribute('itemid') === '/+1/thoughts/1'
    expect(page_context({ path: '/' }, { on_screen: seen }).types).toEqual({
      '/thoughts': 1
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
})
