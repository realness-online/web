import { describe, it, expect } from 'vitest'
import { close_edges, sample_path } from '@/utils/close-edges'

describe('sample_path', () => {
  it('follows relative lines back to the start', () => {
    const points = sample_path('m0 0h2v2h-2Z', 1).filter(Boolean)
    expect(points[0]).toEqual([0, 0])
    expect(points).toContainEqual([2, 2])
    expect(points.at(-1)).toEqual([0, 0])
  })
})

describe('close_edges', () => {
  it('finds the border two touching cells share', () => {
    const edges = close_edges([
      { fill: '#000000', d: 'M0 0h10v10H0Z' },
      { fill: '#ffffff', d: 'M10 0h10v10H10Z' }
    ])
    expect(edges).toHaveLength(1)
    expect(edges[0].strength).toBe(1)
    expect(edges[0].d).toContain('10.0,')
  })

  it('finds a border across a small seam', () => {
    const edges = close_edges([
      { fill: '#000000', d: 'M0 0h10v10H0Z' },
      { fill: '#ffffff', d: 'M11 0h10v10H11Z' }
    ])
    expect(edges).toHaveLength(1)
  })

  it('finds no border between cells far apart', () => {
    const edges = close_edges([
      { fill: '#000000', d: 'M0 0h10v10H0Z' },
      { fill: '#ffffff', d: 'M30 0h10v10H30Z' }
    ])
    expect(edges).toEqual([])
  })
})
