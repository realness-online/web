import assert from 'node:assert/strict'
import { it } from 'node:test'
import { item_html } from '#root/lib/items.js'
import { microdata, parse_html } from '#root/lib/microdata.js'

it('one value comes back plain, repeats as a list in page order', () => {
  const html = `<article itemscope itemtype="/plan">
    <span itemprop="status">active</span>
    <span itemprop="tags">art</span><span itemprop="tags">music</span>
  </article>`
  assert.deepEqual(microdata(html, 'plan'), [
    { status: 'active', tags: ['art', 'music'] }
  ])
})

it('reads each value from where the spec keeps it', () => {
  const html = `<div itemscope itemtype="/thing">
    <meta itemprop="a" content="meta">
    <img itemprop="b" src="pic.png">
    <a itemprop="c" href="/x">label</a>
    <data itemprop="d" value="7">seven</data>
    <time itemprop="e" datetime="2026-12-31">today</time>
    <time itemprop="f">2026-12-30</time>
    <span itemprop="g">some <b>bold</b> &amp; text</span>
    <span itemprop="h" value="ignored">shown</span>
  </div>`
  assert.deepEqual(microdata(html, 'thing'), [
    {
      a: 'meta',
      b: 'pic.png',
      c: '/x',
      d: '7',
      e: '2026-12-31',
      f: '2026-12-30',
      g: 'some bold & text',
      h: 'shown'
    }
  ])
})

it('an item inside an item is its own object, and its fields stay inside', () => {
  const html = `<article itemscope itemtype="/plan">
    <span itemprop="name">outer</span>
    <div itemprop="owner" itemscope><span itemprop="name">Scott</span></div>
  </article>`
  assert.deepEqual(microdata(html, 'plan'), [
    { name: 'outer', owner: { name: 'Scott' } }
  ])
})

it('one element can carry several property names', () => {
  const html = `<p itemscope itemtype="/x"><span itemprop="a b">v</span></p>`
  assert.deepEqual(microdata(html, 'x'), [{ a: 'v', b: 'v' }])
})

it('follows itemref, as in the spec example', () => {
  const html = `<div itemscope id="amanda" itemref="a b"></div>
    <p id="a">Name: <span itemprop="name">Amanda</span></p>
    <div id="b" itemprop="band" itemscope itemref="c"></div>
    <div id="c"><p>Band: <span itemprop="name">Jazz Band</span></p>
      <p>Size: <span itemprop="size">12</span> players</p></div>`
  assert.deepEqual(microdata(html), [
    { name: 'Amanda', band: { name: 'Jazz Band', size: '12' } }
  ])
})

it('without a type, returns only top-level items', () => {
  const html = `<div itemscope><div itemprop="x" itemscope></div></div>`
  assert.equal(microdata(html).length, 1)
})

it('reads what item_html writes, lists and nested records included', () => {
  const html = item_html(
    'plan',
    {
      status: 'active',
      end: '2026-10-17T21:27:43.533Z',
      call: '0349-phone.html',
      tags: ['a', 'b'],
      owner: { name: 'Scott' },
      note: 'x < y & "z"'
    },
    { links: ['call'] }
  )
  assert.deepEqual(microdata(html, 'plan'), [
    {
      status: 'active',
      end: '2026-10-17T21:27:43.533Z',
      call: '0349-phone.html',
      tags: ['a', 'b'],
      owner: { name: 'Scott' },
      note: 'x < y & "z"'
    }
  ])
})

it('reads poster layers and the shades inside them', () => {
  const svg = `<svg itemscope itemid="/+1/posters/1" viewBox="0 0 10 10">
    <defs><g id="sand" itemprop="sand" itemscope>
      <path itemprop="light" d="M0 0"/><path itemprop="regular" d="M1 1"/>
    </g></defs><use href="#sand"/></svg>`
  const [poster] = microdata(svg)
  assert.deepEqual(Object.keys(poster.sand), ['light', 'regular'])
})

it('skips comments, doctype, and script text', () => {
  const tree = parse_html(
    '<!doctype html><!-- <b itemprop="x"> --><script>if (a < b) {}</script><p>hi</p>'
  )
  assert.deepEqual(
    tree.children.map(node => node.tag),
    ['script', 'p']
  )
})
