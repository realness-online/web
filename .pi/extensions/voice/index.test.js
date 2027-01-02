import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { product_manifest } from '../../bin/lib/product.js'
import voice, { read_voice, voice_page, with_voice, VOICES } from './index.js'

const prompt = `## Voice\n\n${VOICES.plain}\n\n- Be direct.\n`

test('each voice sets the one standard line', () => {
  assert.match(with_voice(prompt, 'ste-80'), /ASD-STE100/)
  assert.doesNotMatch(with_voice(prompt, 'ste-80'), /ISO 24495/)
  assert.equal(with_voice(with_voice(prompt, 'ste-80'), 'plain'), prompt)
})

test('off drops the standard and keeps the other voice rules', () => {
  const off = with_voice(prompt, 'off')
  assert.doesNotMatch(off, /ISO 24495|ASD-STE100/)
  assert.match(off, /Be direct/)
})

test('a prompt with no standard line stays as it is', () => {
  assert.equal(with_voice('## Voice\n', 'ste-80'), '## Voice\n')
})

test('the page reads back the voice it wrote, and plain when unknown', () => {
  assert.equal(read_voice(voice_page('ste-80')), 'ste-80')
  assert.equal(read_voice(voice_page('nope')), 'plain')
})

const fake = () => {
  const on = {}
  const commands = {}
  const entries = []
  const pi = {
    on: (name, fn) => (on[name] = fn),
    registerCommand: (name, options) => (commands[name] = options),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data })
  }
  const ctx = {
    ui: { setStatus: () => {}, notify: () => {}, select: async () => undefined },
    sessionManager: { getEntries: () => entries }
  }
  const run = () => {
    const event = { systemPromptOptions: { appendSystemPrompt: prompt } }
    on.before_agent_start(event)
    return event.systemPromptOptions.appendSystemPrompt
  }
  return { pi, ctx, on, commands, run }
}

const fc = await import(pathToFileURL(createRequire(product_manifest()).resolve('fast-check')).href)

const names = Object.keys(VOICES)
const step = fc.oneof(
  fc.record({ kind: fc.constant('set'), voice: fc.constantFrom(...names), session: fc.boolean() }),
  fc.record({ kind: fc.constant('new session') }),
  fc.record({ kind: fc.constant('turn') })
)

const line_in = text => names.find(name => VOICES[name] && text.includes(VOICES[name])) ?? 'off'

test('any run of /voice steps: each turn writes in the voice the model expects', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 25 }), async steps => {
      const page = join(mkdtempSync(join(tmpdir(), 'voice-')), 'Voice.html')
      const model = { saved: 'plain', here: undefined }
      let s = fake()
      voice(s.pi, { page })
      s.on.session_start({}, s.ctx)
      for (const next of steps) {
        if (next.kind === 'set') {
          await s.commands.voice.handler(`${next.voice}${next.session ? ' session' : ''}`, s.ctx)
          if (next.session) model.here = next.voice
          else [model.saved, model.here] = [next.voice, undefined]
        } else if (next.kind === 'new session') {
          s = fake()
          voice(s.pi, { page })
          s.on.session_start({}, s.ctx)
          model.here = undefined
        }
        assert.equal(line_in(s.run()), model.here ?? model.saved)
      }
    }),
    { numRuns: 200 }
  )
})

test('/voice saves for all sessions; session overrides only this one', async () => {
  const page = join(mkdtempSync(join(tmpdir(), 'voice-')), 'Voice.html')
  const a = fake()
  voice(a.pi, { page })
  a.on.session_start({}, a.ctx)
  assert.match(a.run(), /ISO 24495/)

  await a.commands.voice.handler('ste-80', a.ctx)
  assert.equal(read_voice(readFileSync(page, 'utf8')), 'ste-80')
  assert.match(a.run(), /ASD-STE100/)

  await a.commands.voice.handler('off session', a.ctx)
  assert.doesNotMatch(a.run(), /ISO 24495|ASD-STE100/)
  assert.equal(read_voice(readFileSync(page, 'utf8')), 'ste-80')

  a.on.session_start({}, a.ctx)
  assert.doesNotMatch(a.run(), /ASD-STE100/)

  const b = fake()
  voice(b.pi, { page })
  b.on.session_start({}, b.ctx)
  assert.match(b.run(), /ASD-STE100/)
})
