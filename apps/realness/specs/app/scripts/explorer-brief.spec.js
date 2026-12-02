import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  explorer_brief,
  read_skills
} from '#root/scripts/lib/explorer-brief.js'

let root

const skill = (folder, text) => {
  mkdirSync(join(root, '.pi/skills', folder), { recursive: true })
  if (text !== null)
    writeFileSync(join(root, '.pi/skills', folder, 'SKILL.md'), text)
}

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('read_skills', () => {
  it('reads one-line, quoted, and folded fields, and skips nameless skills', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    skill('plain', '---\nname: plain\ndescription: One line.\n---\n')
    skill('quoted', '---\nname: "quoted"\ndescription: \'Said.\'\n---\n')
    skill(
      'folded',
      '---\nname: folded\ndescription: >-\n  First part\n  second part\nnext: x\n---\n'
    )
    skill('blank', '---\nname: blank\ndescription:\n---\n')
    skill('nameless', '---\ndescription: none\n---\n')
    skill('no-front', '# just text\n')
    skill('empty', null)
    expect(
      read_skills(root).sort((a, b) => a.name.localeCompare(b.name))
    ).toEqual([
      { name: 'blank', description: '', path: '.pi/skills/blank/SKILL.md' },
      {
        name: 'folded',
        description: 'First part second part',
        path: '.pi/skills/folded/SKILL.md'
      },
      {
        name: 'plain',
        description: 'One line.',
        path: '.pi/skills/plain/SKILL.md'
      },
      {
        name: 'quoted',
        description: 'Said.',
        path: '.pi/skills/quoted/SKILL.md'
      }
    ])
  })
})

describe('explorer_brief', () => {
  it('answers only for its own module', () => {
    const plugin = explorer_brief()
    expect(plugin.resolveId('other')).toBeNull()
    expect(plugin.resolveId('virtual:explorer-brief')).toBe(
      '\0virtual:explorer-brief'
    )
    expect(plugin.load.call({ addWatchFile: () => {} }, 'other')).toBeNull()
  })
})
