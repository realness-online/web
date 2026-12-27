import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const calls = []
let transcript = []

const any = name =>
  new Proxy(function () {}, {
    get: (_target, key) => {
      if (key === 'then') return undefined
      return any(`${name}.${String(key)}`)
    },
    apply: () => any(name)
  })

const view = {
  value: {
    docs: {},
    entries: [{ model: [{ role: 'assistant', content: 'Still here.' }] }]
  },
  start: () => {},
  stop: async () => {}
}

const root = {
  configure: async () => {},
  reset: async handoff => calls.push(['reset', handoff]),
  waitForIdle: async () => {},
  watch: async () => view,
  submit: async input => {
    calls.push(['submit', input.content])
    return { wait: async () => {} }
  }
}

vi.mock('/pi-durable.browser.js', () => {
  const pi = {
    BACKGROUND_CONTEXT: 'background',
    BrowserHtmlStorage: { open: async () => any('storage') },
    Harness: { open: async () => ({ root: async () => root }) },
    readTranscript: async () => transcript,
    createModels: () => any('models'),
    createRegistry: () => any('registry'),
    defineExtension: () => any('extension'),
    createToolSearchExtension: () => any('search'),
    createCodemodeExtension: () => any('codemode'),
    createBashTool: () => any('bash'),
    createReadTool: () => any('read'),
    createWriteTool: () => any('write'),
    createEditTool: () => any('edit'),
    InlineCodemodeSandbox: function () {},
    hook: () => any('hook'),
    section: () => any('section'),
    GenerationTask: any('task'),
    createProvider: () => any('provider'),
    openAICompletionsApi: any('api'),
    entryToHtmlLine: () => '',
    findLatestKind: () => null,
    readTail: async () => []
  }
  return pi
})
vi.mock('@/utils/durable-read', () => ({ read_history: async () => [] }))
vi.mock('@/utils/serverless', () => ({ current_user: { value: null } }))
vi.mock('@/utils/vm-env', () => ({ create_vm_env: () => any('remote') }))
vi.mock('@/utils/explorer-view', () => ({
  claim_view: async () => {},
  compare_tails: () => ({}),
  publish_view: async () => {},
  upstream_note: () => null,
  watch_view: async () => {}
}))
vi.mock('@/utils/chat-session', () => ({
  save_chat_session: async () => null,
  new_chat_session: () => calls.push(['new'])
}))

const said = at => [
  {
    role: 'user',
    content: 'My dog is named Pepper.',
    timestamp: Date.parse(at)
  },
  { role: 'assistant', content: 'Noted.', timestamp: Date.parse(at) }
]

describe('a chat left idle', () => {
  afterEach(() => {
    vi.useRealTimers()
    calls.length = 0
  })

  it('keeps its whole context after six quiet minutes', async () => {
    vi.stubGlobal('fetch', async () => null)
    vi.stubGlobal('WebAssembly', { compileStreaming: async () => null })
    const { ask, fresh } = await import('@/utils/explorer')
    const person = { token: async () => 'token', user_id: 'person' }
    vi.useFakeTimers({ now: Date.parse('2026-12-09T10:00:00Z') })
    await ask({ ...person, text: 'My dog is named Pepper.' })
    transcript = said('2026-12-09T10:00:00Z')
    vi.setSystemTime(Date.parse('2026-12-09T10:06:00Z'))
    expect(await fresh(person)).toBe(false)
    await ask({ ...person, text: 'What is my dog named?' })
    expect(calls.filter(([kind]) => kind === 'reset')).toEqual([])
    expect(calls.map(([, text]) => text)).toEqual([
      'My dog is named Pepper.',
      'What is my dog named?'
    ])
  })

  it('starts a new session after an hour of quiet', async () => {
    const { fresh, history } = await import('@/utils/explorer')
    const person = { token: async () => 'token', user_id: 'person' }
    transcript = said('2026-12-09T10:00:00Z')
    vi.useFakeTimers({ now: Date.parse('2026-12-09T11:01:00Z') })
    expect(await fresh(person)).toBe(true)
    expect(calls).toEqual([['reset', undefined], ['new']])
    calls.length = 0
    await history(person)
    expect(calls).toEqual([['reset', undefined], ['new']])
  })
})

describe('a fresh session note', () => {
  afterEach(() => {
    vi.useRealTimers()
    calls.length = 0
  })

  it('carries the old request, reply, and the remember clause', async () => {
    vi.stubGlobal('fetch', async () => null)
    vi.stubGlobal('WebAssembly', { compileStreaming: async () => null })
    const { fresh, take_fresh_note } = await import('@/utils/explorer')
    const person = { token: async () => 'token', user_id: 'person' }
    transcript = said('2026-12-09T10:00:00Z')
    vi.useFakeTimers({ now: Date.parse('2026-12-09T11:01:00Z') })
    await fresh(person)
    const note = take_fresh_note()
    expect(note).toMatch(/remember tool first/)
    expect(note).toMatch(/Last request: My dog is named Pepper\./)
    expect(note).toMatch(/Last reply: Noted\./)
    expect(take_fresh_note()).toBe(null)
  })
})
