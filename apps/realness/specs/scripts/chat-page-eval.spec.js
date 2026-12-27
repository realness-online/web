import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  readdir as read_dir,
  readFile as read_file
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { main, pages } from '#root/scripts/chat-page-eval.js'

const quiet = { info: () => {} }

describe('c1: the page awareness eval', () => {
  it('asks chat about each open page and passes when it names the right title', async () => {
    const asked = []
    const ask = async message => {
      asked.push(message)
      const page = pages.find(each =>
        message.includes(
          `<dt>title</dt><dd itemprop="title">${each.title}</dd>`
        )
      )
      return `You are on ${page?.title}.`
    }
    const out_dir = await mkdtemp(path.join(tmpdir(), 'page-eval-'))
    const { passed } = await main({ ask, out_dir, log: quiet })
    assert.equal(passed, true)
    assert.equal(asked.length, pages.length)
    for (const message of asked)
      assert.match(
        message,
        /itemscope itemtype="https:\/\/schema.org\/WebPage"/
      )
    const [saved] = await read_dir(out_dir)
    assert.match(
      await read_file(path.join(out_dir, saved), 'utf8'),
      /itemtype="\/chat-page-reply"/
    )
  })

  it('fails when chat names the wrong page', async () => {
    const out_dir = await mkdtemp(path.join(tmpdir(), 'page-eval-'))
    const { passed } = await main({
      ask: async () => 'You are on Thought Feeds.',
      out_dir,
      log: quiet
    })
    assert.equal(passed, false)
  })
})
