import { readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vite-plus/test'
import {
  EXPLORER_ROLE,
  commands,
  explorer_sections,
  skills
} from '@/utils/explorer-brief'
import { EXPLORER_RULES } from '@/utils/explorer-rules'

const harness = path => read_file_sync(resolve('../..', path), 'utf8')
const brief = () =>
  explorer_sections()
    .map(({ text }) => text)
    .join('\n\n')

describe('explorer-brief', () => {
  it('d2: chat starts as named sections, role first', () => {
    const sections = explorer_sections()
    expect(sections.map(({ key }) => key)).toEqual([
      'role',
      'person',
      'room',
      'map'
    ])
    expect(sections[0].text.startsWith(EXPLORER_ROLE)).toBe(true)
    expect(sections[0].text).toContain(EXPLORER_RULES)
    expect(sections.find(({ key }) => key === 'person').text).toContain(
      'Personal Context (Scott)'
    )
    expect(sections.filter(({ text }) => !text.trim())).toEqual([])
  })

  it('m3: chat is told to search past sessions before it answers', () => {
    expect(brief()).toContain('call remember and search past sessions')
  })

  it('k4: chat is told it reaches thoughts and posters off the page', () => {
    expect(brief()).toContain('on the open page or off it')
    expect(brief()).toContain('thoughts lists their thoughts')
    expect(brief()).toContain('When you hold an itemid, use it.')
    expect(brief()).not.toContain('anything on the open page')
  })

  it('s1: chat works in its tab first and reaches for the actor last', () => {
    const text = brief()
    expect(text.indexOf('Work in this tab first')).toBeLessThan(
      text.indexOf('bash')
    )
    expect(text).toContain('can take a minute to start')
    expect(text).toContain('never search files for them')
    expect(text).toContain('remove deletes one of their statements')
  })

  it('b3, r4: the room section says each message starts with the open page as microdata', () => {
    const room = explorer_sections().find(({ key }) => key === 'room').text
    expect(room).toContain('Each message starts with one HTML article')
    expect(room).toContain('Schema.org WebPage microdata')
    for (const part of ['person:', 'note:', 'names:'])
      expect(room).toContain(`- ${part}`)
    expect(room).toContain('You work in two places.')
    expect(room).toContain('Most work uses both')
    expect(room).toContain('Answer from that article first')
    expect(room).toContain('shows an image that sits in its own folder')
  })

  it('p1: chat starts with its own role and rules', () => {
    expect(brief()).toContain(EXPLORER_RULES)
  })

  it('c3: chat carries its own rules, not the Mac harness rules', () => {
    const own = explorer_sections()
      .filter(({ key }) => key !== 'person')
      .map(({ text }) => text)
      .join('\n\n')
    expect(own).not.toContain(harness('.pi/agent/APPEND_SYSTEM.md').trim())
    expect(own).not.toMatch(/work\/<project>|\bgit\b|Cursor/)
    expect(own).not.toMatch(/APPEND_SYSTEM/)
  })

  it('c2: a skill is listed once, never pasted', () => {
    expect(brief()).not.toContain(
      harness('.pi/skills/projects/SKILL.md').trim()
    )
    expect(brief()).not.toContain(harness('.pi/skills/vault/SKILL.md').trim())
    expect(brief()).toContain('- projects:')
    expect(brief()).toContain('- vault:')
    expect(brief().match(/^# Skill: /gm)).toBeNull()
  })

  it('a0: chat knows every harness skill and where its SKILL.md is', () => {
    const names = skills.map(skill => skill.name)
    expect(names).toContain('projects')
    expect(names).toContain('soundness')
    expect(brief()).toContain(
      'under /realness/.pi/: a skill at skills/<name>/SKILL.md'
    )
    expect(brief()).toContain('- soundness: ')
    expect(skills.every(skill => skill.description)).toBe(true)
  })

  it('d2: the skill map is one short line per skill', () => {
    const map = explorer_sections().find(({ key }) => key === 'map').text
    const lines = map.split('\n').filter(line => line.startsWith('- '))
    expect(lines.length).toBe(commands.length)
    expect(lines.every(line => line.length <= 200)).toBe(true)
  })

  it("s1: the slash list holds pi's prompts beside its skills", () => {
    const names = commands.map(command => command.name)
    expect(names).toContain('page')
    expect(names).toContain('projects')
    expect(commands.every(command => command.description)).toBe(true)
  })

  it('s1: the map lists each prompt with the file chat reads for it', () => {
    const map = explorer_sections().find(({ key }) => key === 'map').text
    expect(map).toContain('a command at prompts/<name>.md')
    expect(map).toContain('- /page: ')
    expect(map).not.toContain('/autoresearch')
  })

  it('d3: the map names the tools chat loads with tool_search', () => {
    const map = explorer_sections().find(({ key }) => key === 'map').text
    expect(map).toMatch(/tool_search/)
    expect(map).toMatch(/\bremember\b/)
    expect(map).not.toMatch(/\bproject_tooling\b/)
    expect(map).not.toMatch(/experiment/)
  })

  it('d4: the map tells chat it can run one script for many calls', () => {
    const map = explorer_sections().find(({ key }) => key === 'map').text
    expect(map).toMatch(/codemode/)
  })

  it('c2: the skill list holds browser skills only', () => {
    const names = skills.map(skill => skill.name)
    expect(names).not.toContain('apple-mail')
    expect(names).not.toContain('editor')
    expect(names).not.toContain('zoom-to-ableton')
    expect(names).toContain('page')
    expect(names).toContain('vault')
  })
})
