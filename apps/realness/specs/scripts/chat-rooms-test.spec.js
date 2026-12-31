import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { judge, used_actor } from '../../scripts/chat-rooms-test.js'

const expected = {
  room: 'tab',
  tool: 'read',
  path: 'Projects/plan.md',
  reply: 'next step'
}
const read = {
  name: 'read',
  args: { path: 'people/+1/vault/Projects/plan.md' },
  failed: false
}

describe('chat room judge', () => {
  it('passes a tab turn that read the file, started no actor, and answered', () => {
    assert.deepEqual(
      judge(expected, {
        calls: [read],
        reply: 'The next step is f5.',
        fetched: [{ url: '/v1/vault/note', method: 'GET' }]
      }),
      []
    )
  })

  it('names each miss: no read, an actor, a reply without the fact', () => {
    assert.deepEqual(
      judge(expected, {
        calls: [],
        reply: 'Done.',
        fetched: [{ url: '/v1/actors', method: 'POST' }]
      }),
      [
        'no read of Projects/plan.md',
        'started an actor',
        'reply lacks "next step"'
      ]
    )
  })

  it('a failed read is a miss', () => {
    assert.deepEqual(
      judge(expected, {
        calls: [{ ...read, failed: true }],
        reply: 'next step',
        fetched: []
      }),
      ['read of Projects/plan.md failed']
    )
  })

  it('an actor list read is no actor start', () => {
    assert.equal(used_actor([{ url: '/v1/actors', method: 'GET' }]), false)
    assert.equal(
      used_actor([{ url: '/v1/actors/a1/exec', method: 'POST' }]),
      true
    )
  })
})
