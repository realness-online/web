import { readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { person_text } from '@/utils/explorer-person'

describe('the person', () => {
  it("d11: sends the chat rooms of the person's AGENTS.md", () => {
    const own = read_file_sync(resolve('../..', 'AGENTS.md'), 'utf8').trim()
    expect(own).toContain('Personal Context')
    expect(person_text).toContain('Personal Context')
    expect(person_text).toContain('Keep replies short')
    expect(person_text).not.toContain('This is your Realness computer')
  })

  it('d11: leaves out the Mac rooms', () => {
    expect(person_text).not.toContain('| Project |')
    expect(person_text).not.toContain('## Learnings')
    expect(person_text).not.toContain('## Working preferences')
    expect(person_text.length).toBeLessThan(1000)
  })
})
