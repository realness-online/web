import { describe, expect, it, vi } from 'vitest'
import {
  FILE_WAITING,
  PLAN_MADE,
  announce_plan,
  keep_vault_file,
  made_plan,
  on_plan_written,
  on_vault_write,
  plan_place,
  plan_writes,
  vault_writes
} from '@/utils/chat-plan'

const plan =
  '---\nitemid: "/+1628/projects/1796688513000"\ncreated: 2026-12-07\n---\n# Onboarding'

describe('a4: what chat writes reaches the Vault page', () => {
  it('names the plan a write made, as a file or a folder plan', () => {
    expect(made_plan({ path: 'vault/Projects/a.md', content: plan })).toBe(
      '/+1628/projects/1796688513000'
    )
    expect(
      made_plan({ path: '/realness/vault/Projects/a/index.md', content: plan })
    ).toBe('/+1628/projects/1796688513000')
    expect(
      made_plan({ path: 'vault/Projects/a/b/index.md', content: plan })
    ).toBe('/+1628/projects/1796688513000')
  })

  it('names nothing for a note, a plan script, or a plan with no itemid', () => {
    expect(made_plan({ path: 'vault/Notes/a.md', content: plan })).toBeNull()
    expect(
      made_plan({ path: 'vault/Projects/a/notes.md', content: plan })
    ).toBeNull()
    expect(
      made_plan({ path: 'vault/Projects/a.md', content: '# Plan' })
    ).toBeNull()
    expect(made_plan()).toBeNull()
  })

  it('places a plan inside the vault', () => {
    expect(plan_place('/realness/vault/Projects/a/index.md')).toBe(
      'Projects/a/index.md'
    )
    expect(plan_place('vault/Notes/a.md')).toBeNull()
  })

  it('the write tool still writes, then hands over each plan file', async () => {
    const write = { name: 'write', execute: vi.fn(async () => 'written') }
    const on_plan = vi.fn()
    const tool = plan_writes(write, on_plan)
    expect(tool.name).toBe('write')
    const params = { path: 'vault/Projects/a.md', content: plan }
    expect(await tool.execute('call-1', params)).toBe('written')
    expect(on_plan).toHaveBeenCalledWith(params)
    await tool.execute('call-2', { path: 'vault/Notes/a.md', content: plan })
    expect(on_plan).toHaveBeenCalledTimes(1)
  })

  it('a failed write hands over nothing', async () => {
    const on_plan = vi.fn()
    const tool = plan_writes(
      {
        execute: async () => {
          throw new Error('disk')
        }
      },
      on_plan
    )
    await expect(
      tool.execute({ path: 'vault/Projects/a.md', content: plan })
    ).rejects.toThrow('disk')
    expect(on_plan).not.toHaveBeenCalled()
  })

  it("copies a written or edited markdown file to the person's cloud vault", async () => {
    const store = { upload: vi.fn(async () => ({})) }
    const cloud = await keep_vault_file(
      { path: '/realness/vault/Projects/a/index.md', content: plan },
      { owner: '+1628', store }
    )
    expect(cloud).toEqual({
      cloud: 'people/+1628/vault/Projects/a/index.md',
      waiting: false
    })
    expect(store.upload).toHaveBeenCalledWith(cloud.cloud, plan, {
      contentType: 'text/markdown',
      headers: { 'x-realness-from': 'chat' }
    })
  })

  it('b5: an archived plan write waits for the actor return, so the move stays whole', async () => {
    const store = { upload: vi.fn(async () => ({})) }
    expect(
      await keep_vault_file(
        {
          path: '/realness/vault/Archive/Projects/a.md',
          content: '---\nitemid: "/+1/projects/1"\narchived: 2026-12-16\n---\n'
        },
        { owner: '+1', store }
      )
    ).toBeNull()
    expect(store.upload).not.toHaveBeenCalled()
  })

  it('a script goes up marked as chat, to wait in quarantine', async () => {
    const store = { upload: vi.fn(async () => ({})) }
    const sent = await keep_vault_file(
      { path: 'vault/Projects/a/run.sh', content: 'echo' },
      { owner: '+1', store }
    )
    expect(sent).toEqual({
      cloud: 'people/+1/vault/Projects/a/run.sh',
      waiting: true
    })
    expect(store.upload.mock.calls[0][2].headers).toEqual({
      'x-realness-from': 'chat'
    })
  })

  it('sends nothing when signed out, or for a file outside the vault', async () => {
    const store = { upload: vi.fn() }
    expect(
      await keep_vault_file(
        { path: 'vault/Projects/a.md', content: plan },
        { store }
      )
    ).toBeNull()
    expect(
      await keep_vault_file(
        { path: 'work/a.md', content: plan },
        { owner: '+1', store }
      )
    ).toBeNull()
    expect(store.upload).not.toHaveBeenCalled()
  })

  it('an edit reaches the cloud: every VM write goes through, a failed one does not', async () => {
    const sent = []
    const files = {
      writeFile: vi.fn(async path =>
        path.includes('fail') ? { ok: false } : { ok: true }
      ),
      absolutePath: async path => ({ ok: true, value: `/realness/${path}` })
    }
    const wrapped = vault_writes(files, params => sent.push(params))
    expect(await wrapped.writeFile('vault/Projects/a.md', 'edited')).toEqual({
      ok: true
    })
    await wrapped.writeFile('vault/fail.md', 'x')
    expect(sent).toEqual([
      { path: '/realness/vault/Projects/a.md', content: 'edited' }
    ])
  })

  it('a failed upload never fails the write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = {
      upload: vi.fn(async () => {
        throw new Error('403')
      })
    }
    expect(
      await on_vault_write(
        { path: 'vault/a.md', content: 'x' },
        { owner: '+1', store: broken }
      )
    ).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a5: a file that must wait tells the page', async () => {
    const heard = vi.fn()
    const listen = event => heard(event.detail)
    globalThis.addEventListener(FILE_WAITING, listen)
    const store = { upload: vi.fn(async () => ({})) }
    await on_vault_write(
      { path: '/realness/vault/Projects/a/run.sh', content: 'echo' },
      { owner: '+1', store }
    )
    await on_vault_write(
      { path: '/realness/vault/Projects/a.md', content: 'ok' },
      { owner: '+1', store }
    )
    expect(heard.mock.calls).toEqual([['Projects/a/run.sh']])
    globalThis.removeEventListener(FILE_WAITING, listen)
  })

  it('a written plan opens its page', () => {
    const heard = vi.fn()
    const listen = event => heard(event.detail)
    globalThis.addEventListener(PLAN_MADE, listen)
    on_plan_written({ path: 'vault/Projects/a.md', content: plan })
    on_plan_written({ path: 'vault/Projects/b.md', content: '# no itemid' })
    expect(heard.mock.calls).toEqual([['/+1628/projects/1796688513000']])
    globalThis.removeEventListener(PLAN_MADE, listen)
  })

  it('announces the plan to the page', () => {
    const heard = vi.fn()
    const listen = event => heard(event.detail)
    globalThis.addEventListener(PLAN_MADE, listen)
    announce_plan('/+1628/projects/1')
    expect(heard).toHaveBeenCalledWith('/+1628/projects/1')
    globalThis.removeEventListener(PLAN_MADE, listen)
  })
})
