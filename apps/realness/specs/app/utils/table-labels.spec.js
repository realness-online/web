import { describe, expect, it } from 'vite-plus/test'
import { label_cells } from '@/utils/table-labels'

const page = html => new DOMParser().parseFromString(html, 'text/html')

describe('table labels', () => {
  it('names each cell after its column, for the narrow-screen stack', () => {
    const doc = label_cells(
      page(`<table><thead><tr><th>id</th><th>Done when</th></tr></thead>
        <tbody><tr><td>k1</td><td>A page records it</td></tr></tbody></table>`)
    )
    const cells = [...doc.querySelectorAll('td')]
    expect(cells.map(cell => cell.dataset.label)).toEqual(['id', 'Done when'])
  })

  it('leaves a table with no header row as it is', () => {
    const doc = label_cells(page('<table><tr><td>a</td></tr></table>'))
    expect(doc.querySelector('td').dataset.label).toBeUndefined()
  })
})
