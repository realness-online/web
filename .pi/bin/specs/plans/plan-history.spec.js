import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visit_of } from '../../plans/plan-history.js'

/** @param {string} role @param {string} body */
const message = (role, body) =>
  `<article itemscope itemtype="/sessions/message" itemid="/sessions/s1/a"><span itemprop="timestamp">2026-12-08T20:00:00Z</span><div itemprop="message" itemscope><span itemprop="role">${role}</span>${body}</div></article>`

/** @param {string} name @param {string} path @param {string} text */
const call = (name, path, text = '') =>
  `<ol itemprop="content"><li><div itemscope><span itemprop="type">toolCall</span><span itemprop="name">${name}</span><div itemprop="arguments" itemscope><span itemprop="path">${path}</span><span itemprop="newText">${text}</span></div></div></li></ol>`

const asked = message('user', '<span itemprop="content">w1 is done</span>')

test('a session that edited the plan gives one visit with the ask and finished steps', () => {
  const html = asked + message('assistant', call('edit', '/root/vault/Projects/a.md', '| ~~w1~~ ✓ |'))
  assert.deepEqual(visit_of(html, ['vault/Projects/a.md']), {
    session: 's1',
    at: '2026-12-08T20:00:00Z',
    asked: ['w1 is done'],
    finished: ['w1'],
    edits: 1
  })
})

test('a moved plan is found under its old path', () => {
  const html = asked + message('assistant', call('write', 'vault/Projects/old.md'))
  assert.equal(visit_of(html, ['vault/Projects/new.md', 'vault/Projects/old.md'])?.edits, 1)
})

test('reads, and edits to other files, are not visits', () => {
  const html = asked + message('assistant', call('read', 'vault/Projects/a.md') + call('edit', 'vault/Projects/b.md'))
  assert.equal(visit_of(html, ['vault/Projects/a.md']), null)
})
