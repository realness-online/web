import { describe, expect, it } from 'vite-plus/test'
import {
  extension_of,
  for_chat,
  for_room,
  package_of,
  rooms_of
} from '#root/scripts/lib/explorer-brief.js'

describe('rooms', () => {
  it('names the rooms a line lists, and every room when it lists none', () => {
    expect(rooms_of('mac')).toEqual(['mac'])
    expect(rooms_of('mac, chat')).toEqual(['mac', 'chat'])
    expect(rooms_of('')).toEqual(['mac', 'chat'])
  })

  it('keeps a skill for chat only when it names chat', () => {
    expect(for_chat({ rooms: ['chat'] })).toBe(true)
    expect(for_chat({ rooms: ['mac', 'chat'] })).toBe(true)
    expect(for_chat({ rooms: ['mac'] })).toBe(false)
  })

  it('names the package a skill lives in, and none for .pi/skills', () => {
    expect(
      package_of('.pi/agent/npm/node_modules/pi-autoresearch/skills/x/SKILL.md')
    ).toBe('pi-autoresearch')
    expect(package_of('.pi/skills/planning/SKILL.md')).toBeNull()
  })

  it('names the extension folder a tool comes from', () => {
    expect(extension_of('.pi/extensions/project-tooling/index.js')).toBe(
      'project-tooling'
    )
    expect(extension_of('.pi/agent/npm/node_modules/x/index.ts')).toBeNull()
  })

  it('drops a marked section from the other room, heading and all', () => {
    const text = [
      '# Person',
      'Shared line.',
      '## Projects',
      '',
      '<!-- rooms: mac -->',
      '',
      '| Project | What it is |',
      '## Working preferences',
      '- Short replies.'
    ].join('\n')
    const chat = for_room(text, 'chat')
    expect(chat).toContain('Shared line.')
    expect(chat).toContain('Working preferences')
    expect(chat).not.toContain('Projects')
    expect(chat).not.toContain('| Project |')
    expect(for_room(text, 'mac')).toContain('| Project |')
  })

  it('keeps a marked run of lines only for the room it names', () => {
    const text = [
      '## Learnings',
      '- When a build ships, grade it.',
      '<!-- rooms: mac -->',
      '- When the hook runs, check the tree.'
    ].join('\n')
    expect(for_room(text, 'chat')).toBe(
      '## Learnings\n- When a build ships, grade it.'
    )
    expect(for_room(text, 'mac')).toContain('check the tree')
  })
})
