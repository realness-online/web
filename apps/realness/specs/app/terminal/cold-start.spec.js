import { describe, expect, it, vi } from 'vitest'
import { read_items } from '#root/lib/items.js'
import { add_start, save_start, start_timing } from '@/terminal/cold-start.js'

const timing = () => {
  let now = 1000
  const clock = () => now
  const at = new Date('2026-12-17T16:00:00Z')
  return {
    timing: start_timing({ clock, now: () => at }),
    tick: ms => (now += ms)
  }
}

describe('start_timing', () => {
  it('times a cold start stage by stage', () => {
    const { timing: t, tick } = timing()
    t.stage({ source: 'gate', stage: 'starting_halo', state: 'starting' })
    tick(40_000)
    t.stage({
      source: 'gate',
      stage: 'starting_halo',
      state: 'complete',
      elapsed_ms: 40_000
    })
    t.stage({ stage: 'restoring_files', state: 'starting', actor_id: 'a-1' })
    t.stage({ stage: 'restoring_files', state: 'complete', ms: 101_000.4 })
    t.stage({
      stage: 'connecting_terminal',
      state: 'complete',
      ms: 250,
      source: 'terminal'
    })
    tick(102_000)
    t.output()
    expect(t.take()).toEqual({
      at: '2026-12-17T16:00:00.000Z',
      actor: 'a-1',
      total_ms: 142_000,
      page_ms: 143_000,
      starting_halo: 40_000,
      restoring_files: 101_000,
      connecting_terminal: 250
    })
    expect(t.take()).toBeNull()
  })

  it('gives no row for a warm start', () => {
    const { timing: t } = timing()
    t.stage({
      stage: 'connecting_terminal',
      state: 'starting',
      source: 'terminal'
    })
    t.stage({
      stage: 'connecting_terminal',
      state: 'complete',
      ms: 80,
      source: 'terminal'
    })
    t.output()
    expect(t.take()).toBeNull()
  })

  it('gives no row before the first output', () => {
    const { timing: t } = timing()
    t.stage({ stage: 'starting_pi', state: 'starting' })
    expect(t.take()).toBeNull()
  })
})

describe('save_start', () => {
  const row = { at: '2026-12-17T16:00:00.000Z', actor: 'a-1', total_ms: 9000 }

  it('appends a row to the starts page', async () => {
    const first = add_start('', row)
    const store = {
      url: vi.fn(async path => `https://sync/${path}`),
      fetch_file: vi.fn(async () => ({ ok: true, text: async () => first })),
      upload: vi.fn(async () => ({}))
    }
    const path = await save_start(
      { ...row, total_ms: 4000 },
      { owner: '+1555', store }
    )
    expect(path).toBe('people/+1555/vault/Sessions/terminal-starts.html')
    const [, html] = store.upload.mock.calls[0]
    expect(
      read_items(html, 'terminal-start').map(item => item.total_ms)
    ).toEqual(['9000', '4000'])
  })

  it('starts the page when none exists', async () => {
    const store = {
      url: vi.fn(async () => {
        throw new Error('not found')
      }),
      fetch_file: vi.fn(),
      upload: vi.fn(async () => ({}))
    }
    await save_start(row, { owner: '+1555', store })
    const [, html] = store.upload.mock.calls[0]
    expect(html).toMatch(/^<!doctype html>/)
    expect(read_items(html, 'terminal-start')).toHaveLength(1)
  })

  it('saves nothing without an owner or store', async () => {
    expect(await save_start(row, { owner: undefined, store: null })).toBeNull()
  })
})
