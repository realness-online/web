import { readFileSync as read_file } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

const source = read_file(
  join(import.meta.dirname, '../../../src/app/views/Planning.vue'),
  'utf8'
)

describe('plans list on a phone', () => {
  it('shows only the slider in the header, with room above it', () => {
    expect(source).toMatch(
      /@media \(max-width: 40rem\) \{\s*grid-template-columns: minmax\(0, 1fr\);\s*padding-block-start: var\(--base-line\);\s*> nav,\s*> fieldset\[aria-label='View'\] \{\s*display: none;\s*\}\s*> fieldset\[aria-label='Plan view'\] \{\s*grid-column: 1;\s*grid-row: auto;/
    )
  })

  it('puts the phone rules after the wide-screen header rules, so they win', () => {
    expect(source.indexOf('@media (max-width: 40rem)')).toBeGreaterThan(
      source.indexOf('grid-column: 3;')
    )
  })

  it('keeps a wide diagram from stretching the page', () => {
    expect(source).toMatch(
      /> article \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);[\s\S]*?> figure \{\s*min-inline-size: 0;\s*overflow: hidden;/
    )
  })

  it('names each number on a plan card, so Open 8 reads as open steps', () => {
    const nodes = source.slice(source.indexOf("> dl[aria-label='Nodes']"))
    expect(nodes).toMatch(/> div \{\s*display: flex;/)
    expect(nodes.slice(0, nodes.indexOf('dd {'))).not.toMatch(
      /dt \{\s*display: none;/
    )
  })

  it('fits dashboard cards to the phone, inside the page margin', () => {
    expect(source).toMatch(
      /@media \(max-width: 40rem\) \{\s*article\[aria-label='Dashboard'\] > section \{\s*grid-template-columns: minmax\(0, 1fr\);\s*padding-inline: 0;/
    )
  })
})
