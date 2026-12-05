import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mint_itemid } from './itemid.js'

const poster = (id, subject = 'rocks') =>
  `<svg itemscope itemid="${id}"><g itemid="${id}/subjects/${subject}"></g></svg>`

test('a written poster takes a new itemid under its own prefix', () => {
  const out = mint_itemid(poster('/+16282281824/posters/1793921542833'), 1796436000000)
  assert.match(out, /<svg itemscope itemid="\/\+16282281824\/posters\/1796436000001"/)
})

test('a subject id is left alone', () => {
  const out = mint_itemid(poster('/+16282281824/posters/1'), 100)
  assert.match(out, /itemid="\/\+16282281824\/posters\/1\/subjects\/rocks"/)
})

test('two posters in one file take two ids', () => {
  const svg = `${poster('/+1/posters/5')}${poster('/+1/posters/6')}`
  const out = mint_itemid(svg, 200)
  assert.match(out, /posters\/201"/)
  assert.match(out, /posters\/202"/)
})
