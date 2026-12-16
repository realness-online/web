import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { versions_of, visit_of } from '../../plans/plan-history.js'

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

/** @param {string} id @param {string} name @param {string} path @param {string} args */
const tool = (id, name, path, args) =>
  `<li><div itemscope><span itemprop="type">toolCall</span><span itemprop="id">${id}</span><span itemprop="name">${name}</span><div itemprop="arguments" itemscope><span itemprop="path">${path}</span>${args}</div></div></li>`

/** @param {string} id @param {string} text @param {boolean} [failed] */
const result = (id, text, failed = false) =>
  `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">2026-12-08T20:00:02Z</span><div itemprop="message" itemscope><span itemprop="role">toolResult</span><span itemprop="toolCallId">${id}</span><span itemprop="toolName">read</span><ol itemprop="content"><li><div itemscope><span itemprop="type">text</span><pre itemprop="text">${text}</pre></div></li></ol><data itemprop="isError" value="${failed}"></data></div></article>`

const turn = (at, calls) =>
  `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">${at}</span><div itemprop="message" itemscope><span itemprop="role">assistant</span><ol itemprop="content">${calls}</ol></div></article>`

const edit_args = (/** @type {[string, string][]} */ pairs) =>
  `<ol itemprop="edits">${pairs.map(([oldText, newText]) => `<li><div itemscope><span itemprop="oldText">${oldText}</span><pre itemprop="newText">${newText}</pre></div></li>`).join('')}</ol>`

test('every saved version of one plan replays in order and the last equals the file', () => {
  const path = 'vault/Projects/a.md'
  const html = [
    turn('2026-12-08T20:00:00Z', tool('w1', 'write', path, '<pre itemprop="content"># P&#10;&#10;old&#10;</pre>')),
    result('w1', ''),
    turn('2026-12-08T20:00:01Z', tool('e1', 'edit', path, edit_args([['old', 'new']]))),
    result('e1', ''),
    turn('2026-12-08T20:00:02Z', tool('e2', 'edit', path, edit_args([['missing', 'skip']]))),
    result('e2', ''),
    turn('2026-12-08T20:00:03Z', tool('e3', 'edit', path, edit_args([['new', 'final']]))),
    result('e3', '')
  ].join('')
  const versions = versions_of(html, [path])
  assert.equal(versions.length, 3)
  assert.deepEqual(
    versions.map(v => v.at),
    ['2026-12-08T20:00:00Z', '2026-12-08T20:00:01Z', '2026-12-08T20:00:03Z']
  )
  assert.equal(
    versions.at(-1)?.content,
    readFileSync(new URL('../fixtures/plan-history/history.md', import.meta.url), 'utf8')
  )
})

test('a failed edit adds no version', () => {
  const path = 'vault/Projects/a.md'
  const html = [
    turn('2026-12-08T20:00:00Z', tool('w1', 'write', path, '<pre itemprop="content"># P</pre>')),
    result('w1', ''),
    turn('2026-12-08T20:00:01Z', tool('e1', 'edit', path, edit_args([['# P', '# Q']]))),
    result('e1', 'error', true)
  ].join('')
  assert.equal(versions_of(html, [path]).length, 1)
})
