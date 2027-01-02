import assert from 'node:assert/strict'
import { it } from 'node:test'
import * as fc from 'fast-check'
import {
  DEFAULT_VOICE,
  VOICES,
  read_voice,
  voice_page,
  with_voice
} from '#root/lib/voice.js'

const names = Object.keys(VOICES)
const standard = new RegExp(
  Object.values(VOICES)
    .filter(Boolean)
    .map(line => line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g'
)

const line = fc
  .string({ maxLength: 40 })
  .map(text => text.replace(/\n/g, ' '))
  .filter(text => !text.startsWith('Write '))
const lines = fc.array(line, { maxLength: 8 })

const placed = fc
  .record({ before: lines, after: lines, was: fc.constantFrom(...names) })
  .filter(({ was }) => was !== 'off')
  .map(({ before, after, was }) => ({
    was,
    text: [...before, VOICES[was], ...after].join('\n')
  }))
const prompt = placed.map(({ text }) => text)
const voice = fc.constantFrom(...names)

const whole_line = new RegExp(`(?:${standard.source})\n?`, 'g')
const rest = text => text.replace(whole_line, '')
const count = text => text.match(standard)?.length ?? 0

it('leaves one standard line, or none for off', async () => {
  await fc.assert(
    fc.property(prompt, voice, (text, pick) => {
      const out = with_voice(text, pick)
      assert.equal(count(out), pick === 'off' ? 0 : 1)
      if (pick !== 'off') assert.ok(out.includes(VOICES[pick]))
    })
  )
})

it('changes nothing but the standard line', async () => {
  await fc.assert(
    fc.property(placed, voice, ({ was, text }, pick) => {
      const out = with_voice(text, pick)
      if (pick === 'off') assert.equal(out, rest(text))
      else assert.equal(out, text.replace(VOICES[was], VOICES[pick]))
    })
  )
})

it('setting a voice twice is the same as once', async () => {
  await fc.assert(
    fc.property(prompt, voice, (text, pick) => {
      const once = with_voice(text, pick)
      assert.equal(with_voice(once, pick), once)
    })
  )
})

it('the last voice wins, while a line is left to replace', async () => {
  await fc.assert(
    fc.property(prompt, voice, voice, (text, first, last) => {
      fc.pre(first !== 'off')
      assert.equal(
        with_voice(with_voice(text, first), last),
        with_voice(text, last)
      )
    })
  )
})

it('a page reads back its voice, and plain for any other word', async () => {
  await fc.assert(
    fc.property(fc.oneof(voice, fc.string({ maxLength: 12 })), pick => {
      const back = read_voice(voice_page(pick))
      assert.equal(back, pick in VOICES ? pick : DEFAULT_VOICE)
    })
  )
})
