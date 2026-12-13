import { mkdtempSync, readFileSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { write_changed } from '#root/lib/write-changed.js'

const temp_file = () =>
  join(mkdtempSync(join(process.env.TMPDIR, 'write-changed-')), 'tracer.js')

describe('write_changed', () => {
  it('writes a new file', () => {
    const file = temp_file()
    expect(write_changed(file, 'a')).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('a')
  })

  it('leaves a file with the same text untouched', () => {
    const file = temp_file()
    write_changed(file, 'a')
    const old = new Date(2000, 0, 1)
    utimesSync(file, old, old)
    expect(write_changed(file, 'a')).toBe(false)
    expect(statSync(file).mtime).toEqual(old)
  })

  it('writes when the text differs', () => {
    const file = temp_file()
    write_changed(file, 'a')
    expect(write_changed(file, 'b')).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('b')
  })
})
