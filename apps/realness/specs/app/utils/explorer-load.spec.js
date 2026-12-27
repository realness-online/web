import { describe, expect, it, vi } from 'vite-plus/test'
import { lazy_load, load_plan } from '@/utils/explorer'

describe('explorer plan load', () => {
  it('c2: loads a plan folder, or fetches a single plan file, on the actor', async () => {
    const remote = {
      exec: vi.fn(async () => ({ ok: true, value: { exitCode: 0 } }))
    }
    await load_plan(remote, 'vault/Projects/foo')
    expect(remote.exec).toHaveBeenCalledWith(
      ['/usr/local/bin/realness', 'load', 'vault/Projects/foo'],
      {},
      {}
    )
    await load_plan(remote, 'vault/Projects/terminal-start.md')
    expect(remote.exec).toHaveBeenLastCalledWith(
      ['/usr/local/bin/realness', 'fetch', 'vault/Projects/terminal-start.md'],
      {},
      {}
    )
    await load_plan(remote, 'orgs/+realness/Projects/terminal-start')
    expect(remote.exec).toHaveBeenLastCalledWith(
      [
        '/usr/local/bin/realness',
        'load',
        'orgs/+realness/Projects/terminal-start'
      ],
      {},
      {}
    )
    await load_plan(remote, 'orgs/+realness/Projects/youtube.md')
    expect(remote.exec).toHaveBeenLastCalledWith(
      [
        '/usr/local/bin/realness',
        'fetch',
        'orgs/+realness/Projects/youtube.md'
      ],
      {},
      {}
    )
  })

  it('d1: a deferred plan runs no command until the turn needs one', async () => {
    const exec = vi.fn(async () => ({ ok: true, value: { exitCode: 0 } }))
    const remote = lazy_load({ exec })
    remote.defer('vault/Projects/foo')
    expect(exec).not.toHaveBeenCalled()
    await Promise.all([remote.exec('ls', {}, {}), remote.exec('pwd', {}, {})])
    expect(exec.mock.calls.map(([command]) => command)).toEqual([
      ['/usr/local/bin/realness', 'load', 'vault/Projects/foo'],
      'ls',
      'pwd'
    ])
    await remote.exec('date', {}, {})
    expect(exec).toHaveBeenCalledTimes(4)
  })

  it('c2: a failed load stops the turn', async () => {
    const remote = {
      exec: vi.fn(async () => ({ ok: false, error: new Error('sync busy') }))
    }
    await expect(load_plan(remote, 'vault/Projects/foo')).rejects.toThrow(
      'Could not load vault/Projects/foo'
    )
  })
})
