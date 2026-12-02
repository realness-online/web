import { readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vite-plus/test'
import {
  EXPLORER_ROLE,
  explorer_instructions,
  skills
} from '@/utils/explorer-brief'

const harness = path => read_file_sync(resolve('../..', path), 'utf8')

describe('explorer-brief', () => {
  it("p1: chat's first message carries the harness rules and the planning and vault skills", () => {
    const brief = explorer_instructions()
    expect(brief.startsWith(EXPLORER_ROLE)).toBe(true)
    expect(brief).toContain(harness('.pi/agent/APPEND_SYSTEM.md').trim())
    expect(brief).toContain(harness('.pi/skills/planning/SKILL.md').trim())
    expect(brief).toContain(harness('.pi/skills/vault/SKILL.md').trim())
    expect(brief).toContain('Plan work as a directed acyclic graph')
  })

  it('a0: chat knows every harness skill and where its SKILL.md is', () => {
    const brief = explorer_instructions()
    const names = skills.map(skill => skill.name)
    expect(names).toContain('planning')
    expect(names).toContain('soundness')
    expect(brief).toContain(
      '- soundness (/realness/.pi/skills/soundness/SKILL.md): '
    )
    expect(skills.every(skill => skill.description)).toBe(true)
  })
})
