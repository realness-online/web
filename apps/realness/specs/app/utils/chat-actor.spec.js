import { execFileSync as exec_file_sync } from 'node:child_process'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join } from 'node:path'
import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { gate_api, start_actor } from '@/utils/gate'
import { send_chat, watch_chat } from '@/utils/chat'
import { actor_tool, plan_actor } from '@/utils/chat-actor'

vi.mock('@/utils/gate', () => ({
  gate_api: vi.fn(async () => ({ id: 'a-beef' })),
  start_actor: vi.fn(async (_user, { actor }) => ({ id: actor }))
}))
vi.mock('@/utils/chat', () => ({
  send_chat: vi.fn(async () => 'done'),
  watch_chat: vi.fn()
}))

const PLAN = '---\nitemid: "/+1/plans/1"\n---\n\n# Plan\n'
const user = { getIdToken: async () => 'bearer' }

/** A real bash in a temp folder standing in for the chat's actor. */
const folder_shell = () => {
  const root = mkdtemp_sync(join(process.env.TMPDIR ?? '.', 'chat-actor-'))
  mkdir_sync(join(root, 'vault/Projects'), { recursive: true })
  const shell = {
    root,
    exec: async (argv, options) => {
      try {
        const out = exec_file_sync(argv[0], argv.slice(1), {
          cwd: root,
          encoding: 'utf8'
        })
        options.onOutput?.(out, {}, { stream: 'stdout' })
        return { ok: true, value: { exitCode: 0 } }
      } catch (error) {
        return { ok: true, value: { exitCode: error.status ?? 1 } }
      }
    }
  }
  return shell
}

let shell = null
after_each(() => {
  if (shell) rm_sync(shell.root, { recursive: true, force: true })
  shell = null
  vi.clearAllMocks()
})

describe('chat-actor', () => {
  it('a1: reads the actor a plan names in its front matter', () => {
    expect(plan_actor(PLAN)).toBe(null)
    expect(plan_actor('---\nactor: a-12ab\n---\n# Plan\n')).toBe('a-12ab')
    expect(plan_actor('# Plan\nactor: a-12ab\n')).toBe(null)
  })

  it('a1: a plan with no actor gets one, named in its front matter', async () => {
    shell = folder_shell()
    const path = join(shell.root, 'vault/Projects/realness-plan-actors.md')
    write_file_sync(path, PLAN)
    const tool = actor_tool(user, shell)
    const result = await tool.execute({
      action: 'start',
      plan: 'realness-plan-actors'
    })
    expect(read_file_sync(path, 'utf8')).toBe(
      '---\nitemid: "/+1/plans/1"\nactor: a-beef\n---\n\n# Plan\n'
    )
    expect(start_actor).toHaveBeenCalledWith(user, { actor: 'a-beef' })
    expect(result.output[0].text).toBe(
      'realness-plan-actors on a-beef: started'
    )
  })

  it('a1: a plan that names its actor reuses it and hands Pi the skill call', async () => {
    shell = folder_shell()
    mkdir_sync(join(shell.root, 'vault/Projects/realness-leads'))
    write_file_sync(
      join(shell.root, 'vault/Projects/realness-leads/index.md'),
      '---\nactor: a-0042\n---\n# Leads\n'
    )
    await actor_tool(user, shell).execute({
      action: 'send',
      plan: 'realness-leads',
      message: '/planning realness-leads'
    })
    expect(gate_api).not.toHaveBeenCalled()
    expect(start_actor).toHaveBeenCalledWith(user, { actor: 'a-0042' })
    expect(send_chat).toHaveBeenCalledWith(
      user,
      'a-0042',
      '/planning realness-leads'
    )
  })

  it('a1: a plan name with a path in it is refused', async () => {
    shell = folder_shell()
    await expect(
      actor_tool(user, shell).execute({ action: 'start', plan: '../x' })
    ).rejects.toThrow('plan must be a plan name')
  })

  it('c4: send returns at once while Pi works', async () => {
    shell = folder_shell()
    write_file_sync(
      join(shell.root, 'vault/Projects/realness-leads.md'),
      '---\nactor: a-0042\n---\n# Leads\n'
    )
    send_chat.mockImplementationOnce(() => new Promise(() => {}))
    const result = await actor_tool(user, shell).execute({
      action: 'send',
      plan: 'realness-leads',
      message: '/planning realness-leads'
    })
    expect(result.output[0].text).toBe('realness-leads on a-0042: sent')
  })

  it("c4: status reports what each plan's actor is doing", async () => {
    shell = folder_shell()
    write_file_sync(
      join(shell.root, 'vault/Projects/realness-leads.md'),
      '---\nactor: a-0042\n---\n# Leads\n'
    )
    mkdir_sync(join(shell.root, 'vault/Projects/realness-scouts'))
    write_file_sync(
      join(shell.root, 'vault/Projects/realness-scouts/index.md'),
      '---\nactor: a-0043\n---\n# Scouts\n'
    )
    write_file_sync(
      join(shell.root, 'vault/Projects/realness-site.md'),
      '---\nitemid: x\n---\n# Site\n'
    )
    watch_chat.mockImplementation(async (_user, actor) =>
      (async function* () {
        yield {
          type: 'history',
          messages: [
            { role: 'user', text: 'go' },
            { role: 'assistant', text: `${actor} wrote the gate` }
          ]
        }
        if (actor === 'a-0042') yield { type: 'working', on: true }
      })()
    )
    const result = await actor_tool(user, shell).execute({ action: 'status' })
    expect(result.output[0].text.split('\n')).toEqual([
      'realness-leads on a-0042: working - a-0042 wrote the gate',
      'realness-scouts on a-0043: idle - a-0043 wrote the gate'
    ])
  })
})
