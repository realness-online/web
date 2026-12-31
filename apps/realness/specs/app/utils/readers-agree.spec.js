import { describe, it, expect } from 'vite-plus/test'
import { get_item } from '@/utils/item'
import { microdata } from '#root/lib/microdata.js'

const spaced = `<article itemscope itemtype="/thing" itemid="/+1/things/1">
  <span itemprop="name">  Mural  </span></article>`

/**
 * @param {string} html
 * @param {string} type
 */
const both = (html, type) => {
  const { id, type: _type, ...browser } = get_item(html, '/+1/things/1') ?? {}
  const [server] = microdata(html, type)
  return { browser, server }
}

const pages = {
  'repeats become a list': `<article itemscope itemtype="/thing" itemid="/+1/things/1">
    <span itemprop="tag">art</span><span itemprop="tag">music</span></article>`,
  'values from attributes': `<article itemscope itemtype="/thing" itemid="/+1/things/1">
    <meta itemprop="a" content="meta">
    <a itemprop="b" href="/x">label</a>
    <img itemprop="c" src="pic.png">
    <data itemprop="d" value="7">seven</data>
    <time itemprop="e" datetime="2026-12-31">today</time></article>`,
  'entities decode': `<article itemscope itemtype="/thing" itemid="/+1/things/1">
    <span itemprop="name">Tom &amp; Jerry&#39;s</span></article>`,
  'nested items': `<article itemscope itemtype="/thing" itemid="/+1/things/1">
    <span itemprop="name">outer</span>
    <div itemprop="part" itemscope><span itemprop="name">inner</span></div>
  </article>`
}

describe('get_item and microdata() read pages the same way', () => {
  for (const [name, html] of Object.entries(pages))
    it(name, () => {
      const { browser, server } = both(html, 'thing')
      expect(browser).toEqual(server)
    })

  it('the server keeps spaces; file copies need them whole', () => {
    const { browser, server } = both(spaced, 'thing')
    expect(browser.name).toBe('Mural')
    expect(server.name).toBe('  Mural  ')
  })
})
