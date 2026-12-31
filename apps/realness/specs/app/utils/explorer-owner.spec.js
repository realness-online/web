import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const calls = []
const opened = []
const vm_args = []
let transcript = []
let logged = []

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
    BrowserHtmlStorage: {
      open: async () => {
        opened.push('open')
        return any('storage')
      },
      readOnly: async () => {
        opened.push('readOnly')
        return { close: async () => {} }
      }
    },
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
vi.mock('@/utils/durable-read', () => ({ read_history: async () => logged }))
vi.mock('@/utils/serverless', () => ({ current_user: { value: null } }))
vi.mock('@/utils/vm-env', () => ({
  create_vm_env: (...args) => {
    vm_args.push(args)
    return any('remote')
  }
}))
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

describe('a tab that only shows chat', () => {
  it('reads the log without taking it, and takes it at the first turn', async () => {
    vi.stubGlobal('fetch', async () => null)
    vi.stubGlobal('WebAssembly', { compileStreaming: async () => null })
    const { fresh, history } = await import('@/utils/explorer')
    const person = { token: async () => 'token', user_id: 'person' }
    await history(person)
    expect(opened).toEqual(['readOnly'])
    await fresh(person)
    expect(opened).toEqual(['readOnly', 'open'])
    vi.unstubAllGlobals()
  })
})
