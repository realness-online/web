import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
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
  after_each(() => vi.unstubAllGlobals())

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

  it('m1: runs remember on the sync server, not on a VM', async () => {
    const vm = shell('should not run')
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        calls.push({ url, init })
        return Response.json({ text: '1 match for "drawing"' })
      })
    )
    const [tool] = pi_tools(vm, declared, async () => 'tok')
    const result = await tool.execute({ query: 'drawing' })
    expect(vm.calls).toEqual([])
    expect(calls[0].url).toBe('/v1/remember')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers.authorization).toBe('Bearer tok')
    expect(JSON.parse(calls[0].init.body)).toEqual({ query: 'drawing' })
    expect(result).toEqual({
      output: [{ type: 'text', text: '1 match for "drawing"' }]
    })
  })

  it('approves a gate in chat through the same server route as the gate card', async () => {
    const vm = shell('should not run')
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        calls.push({ url, init })
        return new Response(null, { status: 204 })
      })
    )
    const [gate] = pi_tools(
      vm,
      [{ ...declared[1], name: 'approve_gate' }],
      async () => 'tok'
    )
    const file = 'orgs/+team/Projects/plan.md'
    const result = await gate.execute({ file, id: 'G2' })
    expect(vm.calls).toEqual([])
    expect(calls[0].url).toBe('/v1/gates/answer')
    expect(JSON.parse(calls[0].init.body)).toEqual({ file, id: 'G2' })
    expect(result.output[0].text).toBe(`Gate G2 in ${file} is approved.`)
    await gate.execute({ file, id: 'G2', undo: true })
    expect(calls[1].url).toBe('/v1/gates/undo')
  })

  it('refuses an early gate approval in chat with the server reason', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Gate G2 waits on a1', { status: 409 }))
    )
    const [gate] = pi_tools(
      shell(''),
      [{ ...declared[1], name: 'approve_gate' }],
      async () => 'tok'
    )
    await expect(
      gate.execute({ file: 'Projects/p.md', id: 'G2' })
    ).rejects.toThrow('Gate G2 waits on a1')
  })

  it('m1: adds shared sessions when remember asks for other people', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async url => {
        if (url === '/v1/remember')
          return Response.json({ text: '1 match for "drawing"' })
        if (String(url).startsWith('/v1/sessions?'))
          return new Response(
            '<article itemscope itemtype="/page"><dl><dt>path</dt><dd><span itemprop="path">people/+2/vault/Sessions/s.html</span></dd></dl></article>'
          )
        return new Response('', { status: 404 })
      })
    )
    const [tool] = pi_tools(shell(''), declared, async () => 'tok')
    const result = await tool.execute({ query: 'drawing', others: true })
    expect(result.output[0].text).toContain('Shared sessions')
    expect(result.output[0].text).toContain('people/+2/vault/Sessions/s.html')
  })

  it('s1: runs other pi tools on the VM through pi and returns their text', async () => {
    const vm = shell('2 plans\n')
    const [, plans] = pi_tools(vm, declared, async () => 'tok')
    const result = await plans.execute({})
    expect(vm.calls).toEqual([
      [
        'node',
        '.pi/bin/harness/run-tool.js',
        '.pi/extensions/projects/index.js',
        'plans',
        '{}'
      ]
    ])
    expect(result).toEqual({ output: [{ type: 'text', text: '2 plans\n' }] })
  })

  it('reports a tool that fails on the VM', async () => {
    const [, plans] = pi_tools(shell('boom', 1), declared, async () => 'tok')
    await expect(plans.execute({})).rejects.toThrow('plans failed on the VM')
  })
})
