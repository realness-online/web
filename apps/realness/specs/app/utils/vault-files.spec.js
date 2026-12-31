import { describe, expect, it, vi } from 'vite-plus/test'
import { vault_files } from '@/utils/vault-files'

const vm = () => {
  const calls = []
  const call = name =>
    vi.fn(async (...args) => {
      calls.push([name, args[0]])
      return { ok: true, value: 'from vm' }
    })
  return {
    calls,
    absolutePath: async path => ({
      ok: true,
      value: path.startsWith('/') ? path : `/realness/${path}`
    }),
    readTextFile: call('readTextFile'),
    writeFile: call('writeFile'),
    exists: call('exists'),
    fileInfo: call('fileInfo')
  }
}

const copy = () => {
  const held = new Map([['Projects/plan.md', '# Plan']])
  return {
    held,
    read: vi.fn(async place => {
      if (!held.has(place)) throw new Error(`vault read ${place}: 404`)
      return held.get(place)
    }),
    write: vi.fn(async (place, text) => {
      held.set(place, text)
      return { place, clash: false }
    })
  }
}

const make = () => {
  const machine = vm()
  const store = copy()
  const files = vault_files(store, machine, {
    owner: '+1555',
    LineScanner: class {}
  })
  return { machine, store, files }
}

describe('chat files on the vault', () => {
  it('v2: reads and writes a vault note with no actor call', async () => {
    const { machine, store, files } = make()
    expect(await files.readTextFile('vault/Projects/plan.md')).toEqual({
      ok: true,
      value: '# Plan'
    })
    await files.writeFile('/realness/vault/Projects/plan.md', '# New')
    expect(store.held.get('Projects/plan.md')).toBe('# New')
    expect(machine.calls).toEqual([])
  })

  it('reads a vault path from the vault root, with no actor call', async () => {
    const { machine, files } = make()
    expect(await files.readTextFile('Projects/plan.md')).toEqual({
      ok: true,
      value: '# Plan'
    })
    expect(machine.calls).toEqual([])
  })

  it('reads the file a page names, people/<owner>/vault/..., with no actor call', async () => {
    const { machine, files } = make()
    expect(
      await files.readTextFile('people/+1555/vault/Projects/plan.md')
    ).toEqual({ ok: true, value: '# Plan' })
    await files.readTextFile('people/+1999/vault/Projects/plan.md')
    expect(machine.calls).toEqual([
      ['readTextFile', 'people/+1999/vault/Projects/plan.md']
    ])
  })

  it('o5: reads a listed skill from the app copy with no actor call', async () => {
    const machine = vm()
    const files = vault_files(copy(), machine, {
      owner: '+1555',
      LineScanner: class {},
      harness: async () => ({ '.pi/skills/projects/SKILL.md': '# Projects' })
    })
    expect(
      await files.readTextFile('/realness/.pi/skills/projects/SKILL.md')
    ).toEqual({ ok: true, value: '# Projects' })
    await files.readTextFile('/realness/.pi/skills/other/SKILL.md')
    await files.writeFile('/realness/.pi/skills/projects/SKILL.md', '# New')
    expect(machine.calls).toEqual([
      ['readTextFile', '/realness/.pi/skills/other/SKILL.md'],
      ['writeFile', '/realness/.pi/skills/projects/SKILL.md']
    ])
  })

  it('a missing vault note is not found', async () => {
    const { files } = make()
    expect(await files.exists('vault/Projects/none.md')).toEqual({
      ok: true,
      value: false
    })
    const read = await files.readTextFile('vault/Projects/none.md')
    expect(read.error.code).toBe('not_found')
  })

  it('other files and vault media stay on the actor', async () => {
    const { machine, store, files } = make()
    await files.readTextFile('/realness/apps/realness/package.json')
    await files.readTextFile('vault/Posters/cat.jpg')
    await files.writeFile('/tmp/out.txt', 'x')
    expect(machine.calls.map(([name]) => name)).toEqual([
      'readTextFile',
      'readTextFile',
      'writeFile'
    ])
    expect(store.read).not.toHaveBeenCalled()
  })

  it('describes, reads lines, and reads bytes of a vault note', async () => {
    const { store, files } = make()
    store.held.set('Projects/lines.md', 'a\nb\nc')
    const path = 'vault/Projects/lines.md'
    expect(await files.canonicalPath(path)).toEqual({
      ok: true,
      value: '/realness/vault/Projects/lines.md'
    })
    const info = await files.fileInfo(path)
    expect(info.value).toMatchObject({
      name: 'lines.md',
      kind: 'file',
      size: 5
    })
    expect((await files.readTextLines(path)).value).toEqual(['a', 'b', 'c'])
    expect((await files.readTextLines(path, { maxLines: 2 })).value).toEqual([
      'a',
      'b'
    ])
    const bytes = await files.readBinaryFile(path)
    expect(new TextDecoder().decode(bytes.value)).toBe('a\nb\nc')
  })

  it('opens a reader over a vault note', async () => {
    const machine = vm()
    const store = copy()
    const files = vault_files(store, machine, {
      owner: '+1555',
      LineScanner: class {
        constructor(start) {
          this.start = start
        }
        push(bytes) {
          this.size = bytes.length
        }
        finish() {
          return { start: this.start, size: this.size }
        }
      }
    })
    const reader = (await files.openBinaryReader('vault/Projects/plan.md'))
      .value
    expect((await reader.info()).value.size).toBe(6)
    expect(new TextDecoder().decode((await reader.read(2, 4)).value)).toBe(
      'Plan'
    )
    expect((await reader.scanLines({ startLine: 1 })).value).toEqual({
      start: 1,
      size: 6
    })
    await reader.close()
  })

  it('a missing note has no info, lines, bytes, or reader', async () => {
    const { files } = make()
    const path = 'vault/Projects/none.md'
    for (const call of [
      'fileInfo',
      'readTextLines',
      'readBinaryFile',
      'openBinaryReader'
    ])
      expect((await files[call](path)).error.code).toBe('not_found')
  })

  it('a failed vault read or write reports the error', async () => {
    const { store, files } = make()
    store.read.mockRejectedValueOnce(new Error('offline'))
    expect((await files.exists('vault/Projects/plan.md')).error.code).toBe(
      'unknown'
    )
    store.write.mockRejectedValueOnce(new Error('offline'))
    const wrote = await files.writeFile(
      'vault/Projects/plan.md',
      new TextEncoder().encode('# Bytes')
    )
    expect(wrote.error.code).toBe('unknown')
  })

  it('another person vault stays on the actor', async () => {
    const { machine, files } = make()
    await files.readTextFile('/realness/people/+1999/vault/Projects/plan.md')
    await files.readTextFile('/realness/people/+1999/notes.md')
    expect(machine.calls.length).toBe(2)
  })
})
