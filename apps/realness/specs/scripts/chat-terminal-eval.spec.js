import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  readdir as read_dir,
  readFile as read_file
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { main, rooms } from '#root/scripts/chat-terminal-eval.js'

const quiet = { info: () => {} }

describe('t2: the terminal eval', () => {
  it('asks each saved question with the chat rules as its system prompt', async () => {
    const asked = []
    const ask = async (message, system) => {
      asked.push({ message, system })
      return 'Done. The page shows all 4 drawings.'
    }
    const out_dir = await mkdtemp(path.join(tmpdir(), 'terminal-eval-'))
    const { passed } = await main({ ask, out_dir, log: quiet })
    assert.equal(passed, true)
    assert.equal(asked.length, 20)
    for (const room of rooms)
      assert.equal(
        asked.filter(({ message }) => message.startsWith(`${room}\n\n`)).length,
        10
      )
    for (const { system } of asked) {
      assert.match(system, /# The room/)
      assert.match(system, /# How you work/)
    }
    const [saved] = await read_dir(out_dir)
    assert.match(
      await read_file(path.join(out_dir, saved), 'utf8'),
      /itemtype="\/chat-reply"/
    )
  })

  it('fails when a reply names a file or gives a command', async () => {
    const ask = async () =>
      'Saved it as `drawings.md`. Run `node motion.js` next.'
    const out_dir = await mkdtemp(path.join(tmpdir(), 'terminal-eval-'))
    const { passed, summary } = await main({ ask, out_dir, log: quiet })
    assert.equal(passed, false)
    assert.equal(summary.file, 20)
    assert.equal(summary.command, 20)
  })
})
