import { describe, expect, it } from 'vite-plus/test'
import { return_turn, stream_partials, to_lines } from '@/utils/explorer'

const partial = content => ({
  kind: 'value',
  value: { docs: { 'pi.live': { generation: { message: { content } } } } }
})

const idle = { kind: 'value', value: { docs: { 'pi.live': {} } } }

const streamed = async calls => {
  const deltas = []
  const thoughts = []
  const listener = stream_partials(
    text => deltas.push(text),
    text => thoughts.push(text)
  )
  for (const call of calls) await listener(call)
  return { deltas, thoughts }
}

describe('tool calls in Thinking', () => {
  it('streams a tool call as a Thinking line', async () => {
    const call = {
      type: 'toolCall',
      name: 'page',
      arguments: { action: 'read' }
    }
    expect(
      await streamed([
        partial([{ type: 'thinking', thinking: 'Look.' }]),
        partial([{ type: 'thinking', thinking: 'Look.' }, call])
      ])
    ).toEqual({
      deltas: [],
      thoughts: ['Look.', '\n→ page {"action":"read"}\n']
    })
  })

  it('keeps calls and results in the reply a reload shows', () => {
    expect(
      to_lines([
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [
            { type: 'toolCall', name: 'bash', arguments: { command: 'ls' } }
          ]
        },
        { role: 'toolResult', toolName: 'bash', isError: true, content: [] },
        { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }
      ])
    ).toEqual([
      { role: 'user', text: 'hi' },
      {
        role: 'assistant',
        text: 'Done.',
        thinking: '\n→ bash {"command":"ls"}\n← bash failed\n'
      }
    ])
  })
})

describe('stream_partials', () => {
  it('hands on only what each partial adds, text and thinking apart', async () => {
    expect(
      await streamed([
        partial([{ type: 'thinking', thinking: 'Check' }]),
        partial([
          { type: 'thinking', thinking: 'Check first.' },
          { type: 'text', text: 'You are' }
        ]),
        partial([
          { type: 'thinking', thinking: 'Check first.' },
          { type: 'text', text: 'You are in /realness.' }
        ])
      ])
    ).toEqual({
      deltas: ['You are', ' in /realness.'],
      thoughts: ['Check', ' first.']
    })
  })

  it('starts over for the next answer, and skips failed or idle calls', async () => {
    expect(
      await streamed([
        partial([{ type: 'text', text: 'Reading.' }]),
        idle,
        { kind: 'failed', error: new Error('lost') },
        partial([{ type: 'text', text: 'Read it.' }])
      ])
    ).toEqual({ deltas: ['Reading.', 'Read it.'], thoughts: [] })
  })
})

describe('return_turn', () => {
  it('starts no actor when the chat has none', async () => {
    const calls = []
    await return_turn({ exec: async (...args) => calls.push(args) })
    expect(calls).toEqual([])
  })

  it('asks the actor to return its changes after a turn', async () => {
    const calls = []
    await return_turn({
      actor: 'a-1',
      exec: async (...args) => calls.push(args)
    })
    expect(calls).toEqual([
      [
        [
          '/usr/local/bin/node',
          '/usr/local/lib/realness/tools/cli/bin/actor.js',
          'return',
          '--json'
        ],
        {},
        {}
      ]
    ])
  })
})
