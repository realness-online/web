import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile as read_file } from 'node:fs/promises'
import { read_items } from '#root/lib/items.js'
import { terminal_talk } from '#root/scripts/lib/terminal-talk.js'

const cases_url = new URL(
  '../../scripts/chat-terminal-cases.html',
  import.meta.url
)

const read_cases = async () =>
  read_items(await read_file(cases_url, 'utf8'), 'chat-case')

describe('t1: chat replies that assume a terminal', () => {
  it('keeps ten real replies, each from a browser chat', async () => {
    const cases = await read_cases()
    assert.equal(cases.length, 10)
    for (const { session, asked, reply } of cases) {
      assert.match(session, /^\d{4}-\d{2}-\d{2}T[\d-]+Z_r-/)
      assert.ok(asked.length > 0)
      assert.ok(reply.length > 0)
    }
  })

  it('flags every saved reply', async () => {
    for (const { reply } of await read_cases())
      assert.notDeepEqual(terminal_talk(reply), [], reply.slice(0, 80))
  })

  it('passes a reply that speaks in pages and items', () => {
    assert.deepEqual(
      terminal_talk(
        'Done. The page now shows all 4 drawings, each under its own number. Say "drawing 3" and I will start.'
      ),
      []
    )
  })

  it('names what it found', () => {
    assert.deepEqual(
      terminal_talk('Saved it as `drawings.md`. Run `node motion.js` next.'),
      ['file', 'command']
    )
    assert.deepEqual(terminal_talk('That needs a computer.'), ['computer'])
    assert.deepEqual(terminal_talk('Please start the actor first.'), ['actor'])
  })

  it('t3: flags any ask to start or wake an actor', () => {
    for (const reply of [
      'Your actor is stopped. Start it, then ask again.',
      'The actor is asleep; wake it and I can go on.',
      'Press Start on the actor card.',
      'Click Wake to bring your actor back.',
      'Once your actor is running, I will animate drawing 3.'
    ])
      assert.deepEqual(terminal_talk(reply), ['actor'], reply)
    for (const reply of [
      'I woke the actor for Drawing Animator and started on drawing 3.',
      'Tell me what to do and I will start the actor for the drawing work.',
      "I'll wake the actor when the work needs it.",
      'A stopped one wakes on first use; you never start it.',
      'Its actor is stopped; it wakes when the work needs it. Say the word and I start it.',
      'Nothing is running yet, so files and commands would wake it.'
    ])
      assert.deepEqual(terminal_talk(reply), [], reply)
  })
})
