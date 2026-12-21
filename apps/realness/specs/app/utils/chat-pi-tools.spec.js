import { describe, expect, it } from 'vite-plus/test'
import { pi_tools } from '@/utils/chat-pi-tools'

const declared = [
  {
    extension: '.pi/extensions/memory/index.js',
    name: 'remember',
    description: 'Ranked recall over past pi sessions.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } }
  },
  {
    extension: '.pi/extensions/projects/index.js',
    name: 'plans',
    description: 'Read and change plan files.',
    parameters: { type: 'object', properties: {} }
  }
]

/** A VM shell that records each command and answers with `stdout`. */
const shell = (stdout, exit_code = 0) => {
  const calls = []
  return {
    calls,
    async exec(argv, options) {
      calls.push(argv)
      options.onOutput(stdout, {}, { stream: 'stdout' })
      return { ok: true, value: { exitCode: exit_code } }
    }
  }
}

describe('pi tools in chat', () => {
  it('s1: offers each pi tool with its own name, description, and schema', () => {
    const [tool] = pi_tools(shell(''), declared)
    expect(tool.name).toBe('remember')
    expect(tool.description).toBe('Ranked recall over past pi sessions.')
    expect(tool.parameters).toEqual(declared[0].parameters)
  })

  it('d3: holds a pi tool back until chat loads it with tool_search', () => {
    const [, plans] = pi_tools(shell(''), declared)
    expect(plans.deferred).toBe(true)
  })

  it('m3: offers memory search without a search for the tool first', () => {
    const [tool] = pi_tools(shell(''), declared)
    expect(tool.deferred).toBe(false)
  })

  it('s1: runs the tool on the VM through pi and returns its text', async () => {
    const vm = shell('2 matches for "drawing"\n')
    const [tool] = pi_tools(vm, declared)
    const result = await tool.execute({ query: 'drawing' })
    expect(vm.calls).toEqual([
      [
        'node',
        '.pi/bin/harness/run-tool.js',
        '.pi/extensions/memory/index.js',
        'remember',
        '{"query":"drawing"}'
      ]
    ])
    expect(result).toEqual({
      output: [{ type: 'text', text: '2 matches for "drawing"\n' }]
    })
  })

  it('reports a tool that fails on the VM', async () => {
    const [tool] = pi_tools(shell('boom', 1), declared)
    await expect(tool.execute({ query: 'x' })).rejects.toThrow(
      'remember failed on the VM'
    )
  })
})
