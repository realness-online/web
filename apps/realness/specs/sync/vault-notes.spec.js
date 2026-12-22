/**
 * w1: the index reads a large vault a few notes at a time, so a cloud server
 * with little memory never holds every note at once.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { vault_notes } from '#root/src/sync/vault-notes.js'

it('lists only markdown notes when the source can', async () => {
  const listed = Object.fromEntries(
    Array.from({ length: 4 }, (_, at) => [
      `n${at}.md`,
      { version: `v${at}`, updated: '2026-11-21T00:00:00Z' }
    ])
  )
  let full_list = 0
  const source = {
    list: async () => {
      full_list += 1
      throw new Error('the whole vault should not be listed')
    },
    list_markdown: async () => listed,
    read: async path => `# ${path}\n`
  }
  const notes = vault_notes(source)
  await notes.ready()
  assert.equal(full_list, 0)
  assert.equal(notes.db.prepare('SELECT count(*) AS n FROM note').get().n, 4)
})

it('reads only notes changed since a cached page and updates the page', async () => {
  const listed = {
    'same.md': { version: 'v1', updated: '2026-11-21T00:00:00Z' },
    'changed.md': { version: 'v2', updated: '2026-11-22T00:00:00Z' },
    'new.md': { version: 'v1', updated: '2026-11-23T00:00:00Z' }
  }
  const reads = []
  const source = {
    list_markdown: async () => listed,
    list: async () => listed,
    read: async path => {
      reads.push(path)
      return `# ${path}\n`
    }
  }
  const cached = new Map([
    [
      'same.md',
      {
        path: 'same.md',
        version: 'v1',
        updated: listed['same.md'].updated,
        title: 'same',
        text: '# cached same\n'
      }
    ],
    [
      'changed.md',
      {
        path: 'changed.md',
        version: 'v1',
        updated: listed['changed.md'].updated,
        title: 'changed',
        text: '# old changed\n'
      }
    ]
  ])
  let written = null
  const cache = {
    read: async () => cached,
    loaded_from_storage: () => true,
    write: async rows => {
      written = rows
    }
  }
  const notes = vault_notes(source, { cache })
  await notes.ready()
  assert.deepEqual(reads, ['changed.md', 'new.md'])
  assert.equal(notes.db.prepare('SELECT count(*) AS n FROM note').get().n, 3)
  assert.equal(
    notes.db.prepare("SELECT text FROM note WHERE path = 'same.md'").get().text,
    '# cached same\n'
  )
  assert.equal(written.length, 3)
})

it('reads notes a few at a time, and indexes every one', async () => {
  const listed = Object.fromEntries(
    Array.from({ length: 300 }, (_, at) => [
      `n${at}.md`,
      { version: `v${at}`, updated: '2026-11-21T00:00:00Z' }
    ])
  )
  let open = 0
  let most = 0
  const source = {
    list: async () => listed,
    read: async path => {
      open += 1
      most = Math.max(most, open)
      await new Promise(done => setTimeout(done, 1))
      open -= 1
      return `# ${path}\n`
    }
  }
  const notes = vault_notes(source)
  await notes.ready()
  assert.equal(most, 128)
  assert.equal(notes.db.prepare('SELECT count(*) AS n FROM note').get().n, 300)
})
