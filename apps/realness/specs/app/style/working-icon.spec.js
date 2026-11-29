import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const app = join(import.meta.dirname, '../../../src/app')
const vue_files = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? vue_files(join(dir, entry.name))
      : entry.name.endsWith('.vue')
        ? [join(dir, entry.name)]
        : []
  )

describe('loading states', () => {
  it('show the working icon, never a loading word', () => {
    const worded = vue_files(app).filter(file =>
      /role="status">\s*(Loading|Checking|Signing|Working)\b/.test(
        readFileSync(file, 'utf8')
      )
    )
    expect(worded).toEqual([])
  })
})
