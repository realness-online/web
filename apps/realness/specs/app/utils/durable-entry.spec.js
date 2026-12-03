import { readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const entry = read_file_sync(resolve('src/app/utils/durable-entry.js'), 'utf8')

/** Every name the browser bundle hands the app, from its export statements. */
const exported = [...entry.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(match =>
  match[1].split(',').map(name => name.trim())
)

describe('durable browser entry', () => {
  it('d1: exports sections, code mode, and tool search to the app', () => {
    expect(exported).toEqual(
      expect.arrayContaining([
        'section',
        'createCodemodeExtension',
        'createToolSearchExtension',
        'namespacesOf',
        'InlineCodemodeSandbox'
      ])
    )
  })

  it('d1: keeps the harness, model access, and storage it already ships', () => {
    expect(exported).toEqual(
      expect.arrayContaining([
        'Harness',
        'createRegistry',
        'defineExtension',
        'hook',
        'GenerationTask',
        'createModels',
        'BrowserHtmlStorage'
      ])
    )
  })
})
