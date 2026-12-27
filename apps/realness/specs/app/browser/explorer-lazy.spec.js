import { describe, expect, it, vi } from 'vite-plus/test'
import { lazy_load, load_plan, take_fresh_note } from '@/utils/explorer'

const done = { ok: true, value: { exitCode: 0 } }

describe('explorer plan load in the browser', () => {
  it('loads a deferred plan once, before the first command', async () => {
    const exec = vi.fn(async () => done)
    const remote = lazy_load({ exec })
    remote.defer('/+1/projects/1')
    expect(exec).not.toHaveBeenCalled()
    await remote.exec(['ls'], {}, {})
    await remote.exec(['pwd'], {}, {})
    expect(exec.mock.calls.map(([command]) => command)).toEqual([
      ['/usr/local/bin/realness', 'load', '/+1/projects/1'],
      ['ls'],
      ['pwd']
    ])
  })

  it('fetches a note and reports a failed load', async () => {
    const exec = vi.fn(async () => ({ ok: true, value: { exitCode: 1 } }))
    await expect(load_plan({ exec }, 'note.md')).rejects.toThrow(
      'Could not load note.md'
    )
    expect(exec.mock.calls[0][0]).toEqual([
      '/usr/local/bin/realness',
      'fetch',
      'note.md'
    ])
  })

  it('still runs later commands after a failed load', async () => {
    let first = true
    const exec = vi.fn(async () => {
      if (first) {
        first = false
        return { ok: false }
      }
      return done
    })
    const remote = lazy_load({ exec })
    remote.defer('/+1/projects/2')
    await expect(remote.exec(['ls'], {}, {})).rejects.toThrow()
    await expect(remote.exec(['ls'], {}, {})).resolves.toBe(done)
  })

  it('has no fresh note before a fresh start', () => {
    expect(take_fresh_note()).toBeNull()
  })
})
