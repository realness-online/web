import { describe, it, expect } from 'vite-plus/test'
import { group_conflicts, group_waiting, summarize } from '@/utils/waiting'

const change = (path, at, actor = 'a-1') => ({
  path,
  at,
  actor,
  action: 'write'
})

describe('group_waiting', () => {
  it('groups a plan folder into one row and counts each file once', () => {
    const groups = group_waiting([
      change(
        'vault/Projects/harness-optimization/tasks.js',
        '2026-12-12T06:58'
      ),
      change(
        'vault/Projects/harness-optimization/tasks/a/session.html',
        '2026-12-12T06:57'
      ),
      change('vault/Projects/harness-optimization/tasks.js', '2026-12-12T06:52')
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].name).toBe('harness optimization')
    expect(groups[0].files).toBe(2)
    expect(groups[0].changes.map(c => c.at)).toEqual([
      '2026-12-12T06:52',
      '2026-12-12T06:57',
      '2026-12-12T06:58'
    ])
  })

  it('keeps top level files and other senders apart, newest group first', () => {
    const groups = group_waiting([
      change('AGENTS.md', '2026-12-12T06:58'),
      change('vault/Projects/p/index.md', '2026-12-12T07:00', 'a-2')
    ])
    expect(groups.map(g => g.name)).toEqual(['p', 'top level'])
  })
})

describe('summarize', () => {
  it('counts new and changed files once, by kind and plain reason', () => {
    const summary = summarize([
      { path: 't/a/session.html', base: 'new', reasons: 'it carries a script' },
      {
        path: 't/b/session.html',
        base: 'v1',
        reasons: ['it carries a script', 'its itemid names someone else']
      },
      { path: 't/b/session.html', base: 'v2', reasons: 'it carries a script' },
      { path: 't/runs.html', base: 'new' }
    ])
    expect(summary.added).toBe(2)
    expect(summary.changed).toBe(1)
    expect(summary.kinds[0]).toEqual(['session.html', 2])
    expect(summary.reasons).toEqual([['the page has a script', 2]])
  })
})

describe('group_conflicts', () => {
  const at = (file, found) => ({ file, copy: `${file}.conflict`, found })
  it('keeps one burst together and splits bursts apart', () => {
    const groups = group_conflicts([
      at(
        'vault/Sessions/2026-12-16T16-19-57-675Z_x.html',
        '2026-12-16T17:47:00Z'
      ),
      at(
        'vault/Projects/harness-optimization/runs.html',
        '2026-12-16T17:50:00Z'
      ),
      at('quarantine/Waiting.conflict.html', '2026-12-13T22:12:00Z')
    ])
    expect(groups.map(group => group.name)).toEqual([
      'A chat, harness optimization',
      'Leftover copies'
    ])
  })
})
