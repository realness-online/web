import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  explorer_brief,
  read_prompts,
  read_skills,
  read_tools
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
      {
        name: 'blank',
        description: '',
        rooms: ['mac', 'chat'],
        path: '.pi/skills/blank/SKILL.md'
      },
      {
        name: 'folded',
        description: 'First part second part',
        rooms: ['mac', 'chat'],
        path: '.pi/skills/folded/SKILL.md'
      },
      {
        name: 'plain',
        description: 'One line.',
        rooms: ['mac', 'chat'],
        path: '.pi/skills/plain/SKILL.md'
      },
      {
        name: 'quoted',
        description: 'Said.',
        rooms: ['mac', 'chat'],
        path: '.pi/skills/quoted/SKILL.md'
      }
    ])
  })

  it('s1: reads skills from each package in settings, as pi does', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    skill('own', '---\nname: own\ndescription: A.\n---\n')
    const modules = join(root, '.pi/agent/npm/node_modules')
    mkdirSync(join(modules, 'with-skills/skills/loop'), { recursive: true })
    writeFileSync(
      join(modules, 'with-skills/package.json'),
      JSON.stringify({ pi: { skills: ['./skills'] } })
    )
    writeFileSync(
      join(modules, 'with-skills/skills/loop/SKILL.md'),
      '---\nname: loop\ndescription: B.\n---\n'
    )
    mkdirSync(join(modules, 'no-skills'), { recursive: true })
    writeFileSync(
      join(modules, 'no-skills/package.json'),
      JSON.stringify({ pi: { extensions: ['./index.ts'] } })
    )
    writeFileSync(
      join(root, '.pi/agent/settings.json'),
      JSON.stringify({
        packages: ['npm:with-skills', 'npm:no-skills', 'npm:missing']
      })
    )
    expect(
      read_skills(root)
        .map(s => [s.name, s.path])
        .sort((a, b) => a[0].localeCompare(b[0]))
    ).toEqual([
      ['loop', '.pi/agent/npm/node_modules/with-skills/skills/loop/SKILL.md'],
      ['own', '.pi/skills/own/SKILL.md']
    ])
  })

  it('s1: reads prompts from settings and packages, as pi does', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    mkdirSync(join(root, '.pi/prompts'), { recursive: true })
    mkdirSync(join(root, '.pi/agent'), { recursive: true })
    writeFileSync(
      join(root, '.pi/prompts/page.md'),
      '---\ndescription: Make a page\n---\n\nMake a page: $ARGUMENTS\n'
    )
    writeFileSync(
      join(root, '.pi/agent/settings.json'),
      JSON.stringify({ prompts: ['../prompts'] })
    )
    expect(read_prompts(root)).toEqual([
      {
        name: 'page',
        description: 'Make a page',
        rooms: ['mac', 'chat'],
        path: '.pi/prompts/page.md'
      }
    ])
  })

  it('reads the rooms a skill runs in, every room by default', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    skill(
      'mac',
      '---\nname: mac\ndescription: A.\nmetadata:\n  rooms: mac\n---\n'
    )
    skill('any', '---\nname: any\ndescription: B.\n---\n')
    expect(
      read_skills(root)
        .map(s => [s.name, s.rooms])
        .sort((a, b) => a[0].localeCompare(b[0]))
    ).toEqual([
      ['any', ['mac', 'chat']],
      ['mac', ['mac']]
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

  it('leaves a Mac-only skill out of the browser brief', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    skill(
      'mac',
      '---\nname: mac\ndescription: A.\nmetadata:\n  rooms: mac\n---\n'
    )
    skill('any', '---\nname: any\ndescription: B.\n---\n')
    mkdirSync(join(root, '.pi/agent'), { recursive: true })
    writeFileSync(join(root, '.pi/agent/APPEND_SYSTEM.md'), 'Rules.\n')
    const brief = JSON.parse(
      explorer_brief({ root })
        .load.call({ addWatchFile: () => {} }, '\0virtual:explorer-brief')
        .replace('export default ', '')
    )
    expect(brief.skills.map(s => s.name)).toEqual(['any'])
  })

  it('o5: holds each chat skill text with its mac parts cut', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    skill(
      'any',
      '---\nname: any\ndescription: B.\n---\n# Any\n\nBoth.\n\n## Mac\n<!-- rooms: mac -->\nMac only.\n'
    )
    skill(
      'mac',
      '---\nname: mac\ndescription: A.\nmetadata:\n  rooms: mac\n---\n'
    )
    const plugin = explorer_brief({ root })
    expect(plugin.resolveId('virtual:explorer-texts')).toBe(
      '\0virtual:explorer-texts'
    )
    const texts = JSON.parse(
      plugin.load
        .call({ addWatchFile: () => {} }, '\0virtual:explorer-texts')
        .replace('export default ', '')
    )
    expect(Object.keys(texts)).toEqual(['.pi/skills/any/SKILL.md'])
    expect(texts['.pi/skills/any/SKILL.md']).toContain('Both.')
    expect(texts['.pi/skills/any/SKILL.md']).not.toContain('Mac only.')
  })
})

describe('read_tools', () => {
  it("s1: lists every tool pi's extensions register, with the extension that holds it", () => {
    const tools = read_tools(resolve('../..'))
    expect(tools.map(tool => tool.name)).toEqual(
      expect.arrayContaining(['remember', 'project_tooling', 'init_experiment'])
    )
    const remember = tools.find(tool => tool.name === 'remember')
    expect(remember.extension).toBe('.pi/extensions/memory/index.js')
    expect(remember.parameters.type).toBe('object')
  })

  it('lists none where the harness has no tool runner', () => {
    root = mkdtempSync(join(tmpdir(), 'explorer-brief-'))
    expect(read_tools(root)).toEqual([])
  })
})
